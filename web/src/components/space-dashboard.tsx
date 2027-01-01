import { ProjectUpload } from './space-project'
import { useState, type ReactNode } from 'react'
import { useQuery } from '#/lib/react-query'
import { useTranslation } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { deploymentBuckets, windows, type Range, type Deployment } from '#/lib/dashboard-buckets'
import { bytes, compactFor } from '#/lib/format'
import { spaceRequest, type SpaceView, type SpaceProject } from '#/lib/spaces'
import { Legend, Lines, StackedColumns } from './charts'
import { Button } from './ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

type Overview = {
  preview: boolean
  resources: { project: string; cpuMs: number | null; memoryMiB: number | null }[]
  series: { time: number; requests: number; errors: number; bytes: number }[]
  totals: {
    requests: number
    errors: number
    bytes: number
    avgMs: number | null
  }
}

function Panel({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      {children}
    </section>
  )
}

export default function Dashboard({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { i18n } = useTranslation()
  const locale = i18n.language
  const t = (cn: string, en: string) => (locale.startsWith('zh') ? cn : en)
  const [range, setRange] = useState<Range>('24h')
  const { slug, id } = view.current!
  const target = project ? { id: project.id } : {}
  const scope = ['stats', view.user.id, id, view.current!.role, project ? project.id : view.projects.map((p) => p.id)]
  const options = { enabled: !project?.deleting, gcTime: 0, retry: false, refetchInterval: 60000 }
  const traffic = useQuery({
    ...options,
    queryKey: [...scope, 'traffic', range],
    queryFn: () => spaceRequest<Overview>('insights', { slug, op: 'overview', range, ...target }),
  })
  const deployments = useQuery({
    ...options,
    queryKey: [...scope, 'deployments'],
    queryFn: () =>
      spaceRequest<{ items: Deployment[]; sample: boolean }>('releases', {
        slug,
        op: 'list',
        ...target,
      }),
  })
  const resource = traffic.data?.resources.find((row) => row.project === project?.id)
  if (project?.deleting)
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold">{project.name}</h1>
        <p className="text-sm text-muted-foreground">
          {t('删除尚未完成。若上次操作中断，请重试以继续清理。', 'Deletion is incomplete. If interrupted, retry to finish cleanup.')}
        </p>
      </div>
    )
  const stats = traffic.data?.totals
  const periods = {
    '1h': t('最近 1 小时', 'Last hour'),
    '24h': t('最近 24 小时', 'Last 24 hours'),
    '7d': t('最近 7 天', 'Last 7 days'),
  }
  const interval = {
    '1h': t('每 5 分钟', 'Every 5 minutes'),
    '24h': t('每小时', 'Hourly'),
    '7d': t('每 6 小时', 'Every 6 hours'),
  }
  const bucketMs = windows[range].bucket
  const points = deploymentBuckets(deployments.data?.items ?? [], range, deployments.dataUpdatedAt)
  const count = points.reduce((n, p) => n + p.values.reduce((a, b) => a + b, 0), 0)
  const series = [
    { key: 'ready', label: t('成功', 'Ready'), color: '#16a37b' },
    { key: 'error', label: t('失败', 'Failed'), color: '#e05260' },
    { key: 'canceled', label: t('已取消', 'Canceled'), color: '#969ba5' },
    {
      key: 'building',
      label: t('排队或构建中', 'Queued or building'),
      color: '#df9826',
    },
  ]
  const members = view.members.filter((m) => !m.pending)
  const roles = [
    { key: 'owner', label: t('所有者', 'Owner'), color: '#5875d9' },
    { key: 'admin', label: t('管理员', 'Admin'), color: '#17a38c' },
    { key: 'developer', label: t('开发者', 'Developer'), color: '#a07ad9' },
    { key: 'viewer', label: t('查看者', 'Viewer'), color: '#da9b39' },
  ].map((r) => ({
    ...r,
    count: members.filter((m) => m.role === r.key).length,
  }))
  let end = 0
  const stops = roles.map((r) => {
    const start = end
    end += (100 * r.count) / Math.max(1, members.length)
    return r.color + ' ' + start + '% ' + end + '%'
  })
  const requests = t('请求数', 'Requests')
  const outbound = t('出站流量', 'Data sent')
  const releases = t('部署次数', 'Deployments')
  const metrics = [
    project
      ? [t('成功部署', 'Successful deployments'), deployments.data ? points.reduce((sum, point) => sum + point.values[0]!, 0) : '—']
      : [t('当前应用', 'Current apps'), view.projects.length],
    [releases, deployments.data ? count : '—'],
    [requests, stats?.requests.toLocaleString(locale) ?? '—'],
    [outbound, stats ? bytes(stats.bytes) : '—'],
    [t('平均响应时间', 'Avg. response time'), stats?.avgMs == null ? '—' : stats.avgMs.toFixed(1) + ' ms'],
    [t('5xx 错误率', '5xx error rate'), stats?.requests ? ((100 * stats.errors) / stats.requests).toFixed(2) + '%' : '—'],
  ]
  const message = (text: string) => (
    <p role="status" className="grid h-48 place-items-center text-sm text-muted-foreground">
      {text}
    </p>
  )
  const loading = t('正在加载…', 'Loading…')
  const failed = t('数据加载失败，请刷新重试。', 'Could not load data. Refresh to retry.')
  const busy = traffic.isFetching || deployments.isFetching
  const refresh = t('刷新统计', 'Refresh statistics')
  return (
    <div className="@container space-y-4">
      <header className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <h1 className="text-lg font-semibold">{t('统计', 'Dashboard')}</h1>
          {project && (
            <p className="break-all text-sm text-muted-foreground">
              {project.name}
              {project.host && ' · ' + project.host}
            </p>
          )}
        </div>
        <Select value={range} onValueChange={(v) => setRange(v as Range)}>
          <SelectTrigger aria-label={t('时间范围', 'Time range')} className="w-auto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(periods).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="icon"
          disabled={busy}
          aria-label={refresh}
          title={refresh}
          onClick={() => {
            void traffic.refetch()
            void deployments.refetch()
          }}
        >
          <RefreshCw className={busy ? 'animate-spin' : ''} />
        </Button>
      </header>
      {(traffic.data?.preview || deployments.data?.sample) && <p>{t('示例数据', 'Sample data')}</p>}
      <dl className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @5xl:grid-cols-6">
        {metrics.map(([title, value]) => (
          <div key={title} className="rounded-xl border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{title}</dt>
            <dd className="mt-2 break-words text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 @3xl:grid-cols-2">
        {(['requests', 'bytes'] as const).map((key) => {
          const volume = key === 'bytes'
          const title = volume ? outbound : t('请求趋势', 'Request trend')
          const lines = volume
            ? [{ key, label: outbound, color: '#16a38c' }]
            : [
                { key, label: requests, color: '#5875d9' },
                {
                  key: 'errors',
                  label: t('5xx 错误', '5xx errors'),
                  color: '#e05260',
                },
              ]
          return (
            <Panel key={key} title={title} note={interval[range]}>
              {traffic.isError ? (
                message(failed)
              ) : !traffic.data ? (
                message(loading)
              ) : !stats?.requests ? (
                message(t('此时段暂无请求', 'No requests in this period'))
              ) : (
                <>
                  <Lines
                    label={title}
                    area
                    bucketMs={bucketMs}
                    height={192}
                    series={lines}
                    format={(v) => (volume ? bytes(Math.round(v)) : compactFor(v, locale))}
                    points={traffic.data.series.map((p) => ({
                      t: p.time,
                      values: volume ? [p.bytes] : [p.requests, p.errors],
                    }))}
                  />
                  <Legend series={lines} />
                </>
              )}
            </Panel>
          )
        })}
        <Panel title={t('部署状态', 'Deployment status')} note={interval[range]}>
          {deployments.isError ? (
            message(failed)
          ) : !deployments.data ? (
            message(loading)
          ) : !count ? (
            message(t('此时段暂无部署', 'No deployments in this period'))
          ) : (
            <>
              <StackedColumns points={points} series={series} bucketMs={bucketMs} height={192} unit={releases} />
              <Legend series={series} />
            </>
          )}
        </Panel>
        {project ? (
          <Panel title={t('资源使用', 'Resource usage')} note={t('时段平均值', 'Period averages')}>
            {traffic.isError ? (
              message(failed)
            ) : !traffic.data ? (
              message(loading)
            ) : resource?.cpuMs == null && resource?.memoryMiB == null ? (
              message(t('此时段暂无资源采样', 'No resource samples in this period'))
            ) : (
              <dl className="grid min-h-48 grid-cols-2 items-center gap-3 text-center">
                {(
                  [
                    [t('CPU 时间', 'CPU time'), resource.cpuMs, 'ms'],
                    [t('常驻内存', 'Resident memory'), resource.memoryMiB, 'MiB'],
                  ] as const
                ).map(([title, value, unit]) => (
                  <div key={title}>
                    <dt className="text-xs text-muted-foreground">{title}</dt>
                    <dd className="mt-2 text-xl font-semibold tabular-nums">
                      {value == null ? '—' : value.toLocaleString(locale, { maximumFractionDigits: 2 }) + ' ' + unit}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </Panel>
        ) : (
          <Panel title={t('成员角色分布', 'Member roles')} note={t('当前已加入', 'Current members')}>
            <div className="flex min-h-48 flex-wrap items-center justify-evenly gap-5">
              <div
                className="grid size-36 place-items-center rounded-full bg-muted"
                style={{
                  backgroundImage: members.length ? 'conic-gradient(' + stops.join(',') + ')' : undefined,
                }}
              >
                <div className="grid size-28 place-content-center rounded-full bg-card text-center">
                  <strong className="text-2xl font-semibold">{members.length}</strong>
                  <span className="text-xs text-muted-foreground">{t('成员', 'Members')}</span>
                </div>
              </div>
              <dl className="w-40 space-y-3 text-sm">
                {roles.map((role) => (
                  <div key={role.key} className="flex justify-between">
                    <dt className="flex items-center gap-2">
                      <span className="size-2 rounded-full" style={{ background: role.color }} />
                      {role.label}
                    </dt>
                    <dd className="tabular-nums">{role.count}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Panel>
        )}
      </div>
      {project && (
        <div className="flex flex-wrap gap-2 empty:hidden">
          <ProjectUpload view={view} project={project} onUploaded={() => void deployments.refetch()} />
        </div>
      )}
    </div>
  )
}
