import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'

import { ServerSummary } from './this-server'
import { Sparkline } from '#/components/charts'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'

const labels = {
  en: {
    title: 'Observability',
    description: 'Monitor traffic, resource samples and recent events for this workspace.',
    project: 'App',
    range: 'Time range',
    '1h': 'Last hour',
    '24h': 'Last 24 hours',
    '7d': 'Last 7 days',
    overview: 'Overview',
    logs: 'Logs',
    refresh: 'Refresh',
    loading: 'Loading app insights…',
    preview: 'Local preview · Simulated app data',
    empty: 'This workspace has no apps yet.',
    forbidden: 'You no longer have access to these insights.',
    not_found: 'This app is no longer in the workspace.',
    invalid_request: 'The selected filters are invalid.',
    conflict: 'Workspace apps changed. Refresh and try again.',
    unavailable: 'The local analytics service is unavailable. Try again later.',
    requests: 'Requests',
    errors: 'Server errors (5xx)',
    bytes: 'Bytes sent',
    latency: 'Average response time',
    resources: 'App resource samples',
    resourceHint: 'Averages from measured requests in the last hour. Bars are relative to the highest value shown. A dash means no measurement.',
    cpu: 'CPU time (ms)',
    memory: 'Resident memory (MiB)',
    time: 'Time',
    event: 'Event',
    details: 'Details',
    request: 'Request',
    app: 'App output',
    info: 'Info',
    warning: 'Warning',
    error: 'Error',
    logHint: 'Up to 100 recent events. Request URLs and raw application output are excluded because they can contain secrets.',
    noLogs: 'No events in this time range.',
    noTraffic: 'No requests in this time range.',
  },
  'zh-CN': {
    title: '可观测性',
    description: '查看此工作区的流量、资源采样和近期事件。',
    project: '应用',
    range: '时间范围',
    '1h': '最近 1 小时',
    '24h': '最近 24 小时',
    '7d': '最近 7 天',
    overview: '概览',
    logs: '日志',
    refresh: '刷新',
    loading: '正在加载应用监控数据…',
    preview: '本地预览 · 模拟应用数据',
    empty: '此工作区还没有应用。',
    forbidden: '你已无权查看这些监控数据。',
    not_found: '该应用已不在此工作区。',
    invalid_request: '所选筛选条件无效。',
    conflict: '工作区应用已变更，请刷新后重试。',
    unavailable: '本地分析服务暂时不可用，请稍后重试。',
    requests: '请求数',
    errors: '服务器错误（5xx）',
    bytes: '已发送字节数',
    latency: '平均响应时间',
    resources: '应用资源采样',
    resourceHint: '最近 1 小时内已采样请求的平均值。条形按当前显示的最大值缩放，短横线表示暂无采样。',
    cpu: 'CPU 时间（毫秒）',
    memory: '常驻内存（MiB）',
    time: '时间',
    event: '事件',
    details: '详情',
    request: '请求',
    app: '应用输出',
    info: '信息',
    warning: '警告',
    error: '错误',
    logHint: '最多显示 100 条近期事件。出于凭据保护，日志不展示请求网址或应用原始输出。',
    noLogs: '该时间范围内没有事件。',
    noTraffic: '该时间范围内没有请求。',
  },
}

type Range = '1h' | '24h' | '7d'
type Section = 'overview' | 'logs'
type Text = (typeof labels)[keyof typeof labels]
type Project = Pick<SpaceProject, 'id' | 'name'>
type Event = { project: string; time: number } & (
  | { kind: 'request'; method: string; status: number; durationMs: number }
  | { kind: 'app'; stream: 'stdout' | 'stderr'; level: 'info' | 'warning' | 'error' }
)
type Response = { preview: boolean; projects: Project[] } & (
  | {
      op: 'overview'
      series: { time: number; requests: number; errors: number }[]
      totals: { requests: number; errors: number; bytes: number; avgMs: number | null }
      resources: { project: string; cpuMs: number | null; memoryMiB: number | null }[]
    }
  | { op: 'logs'; events: Event[] }
)
type Result = { key: string; data: Response } | { key: string; error: string }
type Props = { view: SpaceView; project?: SpaceProject; op?: Section }
const ranges: Range[] = ['1h', '24h', '7d']
const knownErrors = ['forbidden', 'not_found', 'invalid_request', 'conflict', 'unavailable'] as const

export function SpaceLogs(props: Props) {
  return <SpaceInsights {...props} op="logs" />
}
export function SpaceInsights({ view, project, op = 'overview' }: Props) {
  const { i18n } = useTranslation()
  const locale = i18n.language === 'zh-CN' ? 'zh-CN' : 'en'
  const text = labels[locale]
  const current = view.current
  if (!current)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {text.forbidden}
      </p>
    )
  return (
    <>
      {view.user.admin && op === 'overview' && !project && <ServerSummary />}
      <Insights
        key={JSON.stringify([view.user.id, current.id])}
        op={op}
        slug={current.slug}
        project={project}
        locale={locale}
        text={text}
      />
    </>
  )
}

function Insights({ project, slug, locale, text, op }: Omit<Props, 'view'> & { slug: string; locale: string; text: Text }) {
  const [range, setRange] = useState<Range>('24h')
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const id = project?.id
  const key = JSON.stringify([slug, id, op, range, revision])

  useEffect(() => {
    let current = true
    void spaceRequest<Response>('insights', { slug, op, range, ...(id ? { id } : {}) }).then(
      (data) => {
        if (current) setResult({ key, data })
      },
      (error: unknown) => {
        if (current) setResult({ key, error: error instanceof Error ? error.message : 'unavailable' })
      },
    )
    return () => {
      current = false
    }
  }, [slug, id, op, range, key])

  const active = result?.key === key ? result : null
  const data = active && 'data' in active ? active.data : null
  const error = active && 'error' in active ? (knownErrors.find((code) => code === active.error) ?? 'unavailable') : null
  const fmt = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const time = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const show = (n: number | null) => (n === null ? '—' : fmt.format(n))
  const names = new Map(data?.projects.map((p) => [p.id, p.name]))
  const displayedResources = data?.op === 'overview' ? data.resources : []
  const maxCpu = displayedResources.reduce((max, row) => Math.max(max, row.cpuMs ?? 0), 0)
  const maxMemory = displayedResources.reduce((max, row) => Math.max(max, row.memoryMiB ?? 0), 0)
  const unavailable = error ? (
    <p role="alert" className="rounded-lg border border-error/25 bg-error-soft p-3 text-sm text-foreground">
      {text[error]}
    </p>
  ) : !data ? (
    <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
      {text.loading}
    </p>
  ) : null

  return (
    <section className="min-w-0 space-y-5" aria-labelledby="space-insights-heading">
      <h2 id="space-insights-heading" className="sr-only">
        {op === 'logs' ? text.logs : text.overview}
      </h2>
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={range}
            onValueChange={(value) => {
              if (ranges.includes(value as Range)) setRange(value as Range)
            }}
          >
            <SelectTrigger aria-label={text.range}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ranges.map((value) => (
                <SelectItem key={value} value={value}>
                  {text[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" disabled={!active} onClick={() => refresh((n) => n + 1)}>
            <RefreshCw aria-hidden="true" />
            {text.refresh}
          </Button>
        </div>
        {data?.preview && (
          <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            {text.preview}
          </p>
        )}
        {op === 'overview' && (
          <div className="min-w-0 space-y-4">
            {unavailable}
            {data?.op === 'overview' &&
              (data.projects.length === 0 ? (
                <p className="rounded-lg border p-4 text-sm text-muted-foreground">{text.empty}</p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    {(
                      [
                        [text.requests, show(data.totals.requests), data.series.map((point) => point.requests)],
                        [text.errors, show(data.totals.errors), data.series.map((point) => point.errors)],
                        [text.bytes, show(data.totals.bytes), null],
                        [text.latency, data.totals.avgMs === null ? '—' : `${show(data.totals.avgMs)} ms`, null],
                      ] as const
                    ).map(([name, value, series], index) => (
                      <Card key={name}>
                        <CardHeader>
                          <CardDescription>{name}</CardDescription>
                          <CardTitle className="tabular-nums">{value}</CardTitle>
                        </CardHeader>
                        {series && (
                          <CardContent>
                            <Sparkline values={series} label={name} color={index ? 'var(--tint-rose)' : undefined} className="h-12" />
                          </CardContent>
                        )}
                      </Card>
                    ))}
                  </div>
                  {!data.totals.requests && <p className="text-sm text-muted-foreground">{text.noTraffic}</p>}
                  <Card>
                    <CardHeader>
                      <CardTitle>{text.resources}</CardTitle>
                      <CardDescription>{text.resourceHint}</CardDescription>
                    </CardHeader>
                    <CardContent className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b text-muted-foreground">
                            {[text.project, text.cpu, text.memory].map((label) => (
                              <th scope="col" key={label} className="px-2 py-2 font-medium">
                                {label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {data.resources.map((row) => (
                            <tr key={row.project} className="border-b last:border-b-0">
                              <th scope="row" className="px-2 py-2 font-medium">
                                {names.get(row.project)}
                              </th>
                              <ResourceValue value={row.cpuMs} max={maxCpu} formatted={show(row.cpuMs)} />
                              <ResourceValue value={row.memoryMiB} max={maxMemory} formatted={show(row.memoryMiB)} />
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </CardContent>
                  </Card>
                </>
              ))}
          </div>
        )}
        {op === 'logs' && (
          <div className="min-w-0">
            {unavailable}
            {data?.op === 'logs' && (
              <Card>
                <CardHeader>
                  <CardTitle>{text.logs}</CardTitle>
                  <CardDescription>{text.logHint}</CardDescription>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  {data.events.length ? (
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b text-muted-foreground">
                          {[text.time, text.project, text.event, text.details].map((label) => (
                            <th scope="col" key={label} className="px-2 py-2 font-medium">
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.events.map((event, index) => (
                          <tr key={`${event.project}:${event.time}:${index}`} className="border-b last:border-b-0">
                            <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                              <time dateTime={new Date(event.time).toISOString()}>{time.format(event.time)}</time>
                            </td>
                            <td className="px-2 py-2">{names.get(event.project)}</td>
                            <td className="px-2 py-2">{text[event.kind]}</td>
                            <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                              {event.kind === 'request'
                                ? `${event.method} ${event.status || '—'} · ${show(event.durationMs)} ms`
                                : `${text[event.level]} · ${event.stream}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <p className="text-sm text-muted-foreground">{data.projects.length ? text.noLogs : text.empty}</p>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function ResourceValue({ value, max, formatted }: { value: number | null; max: number; formatted: string }) {
  return (
    <td className="min-w-24 px-2 py-2 tabular-nums">
      {formatted}
      {value !== null && max > 0 && (
        <div aria-hidden="true" className="mt-1 h-1.5 max-w-40 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-chart-1" style={{ width: `${(100 * value) / max}%` }} />
        </div>
      )}
    </td>
  )
}
