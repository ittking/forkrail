import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, RotateCcw } from 'lucide-react'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import { WEB_ENVS, WEB_RANGES, WEB_RANGE_DEFAULT, isWebEnv, isWebRange, type WebEnv, type WebRange } from '#/lib/web-analytics'
import type { SpaceAnalyticsResult } from '#/server/space-analytics'
import { BarList, Legend, Lines } from './charts'
import { Panel, PanelHeader } from './common'
import { countryLabel } from './observability-tabs'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

const words = {
  en: {
    title: 'Website analytics',
    aggregate: 'Visitors are counted separately per app and UTC day.',
    description: 'Page views, visitors, and traffic sources for each app.',
    range: 'Time range',
    environment: 'Environment',
    noProjects: 'This workspace has no apps yet.',
    missing: 'This app is no longer available.',
    loading: 'Loading website analytics…',
    retry: 'Reload',
    forbidden: 'You don’t have access to these analytics.',
    failed: 'Couldn’t load website analytics.',
    unavailable: 'Website analytics are currently unavailable.',
    notRecorded: 'The analytics store is not ready to record website traffic.',
    sample: 'Preview data',
    sampleHint: 'These figures are simulated for this app.',
    views: 'Page views',
    visitors: 'Visitors',
    bounce: 'Bounce rate',
    trends: 'Traffic over time',
    bounceHint: 'The share of sessions with just one page view.',
    noTraffic: 'No visits in this time range and environment.',
    path: 'Top pages',
    country: 'Top countries',
    device: 'Top devices',
    referrer: 'Top referral sources',
    ranges: { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', '12m': 'Last 12 months' },
    envs: { all: 'All environments', production: 'Production', preview: 'Preview' },
    devices: { desktop: 'Desktop', mobile: 'Mobile', tablet: 'Tablet' },
  },
  'zh-CN': {
    title: '网站分析',
    aggregate: '访客按应用和 UTC 自然日分别统计，同一人访问多个应用会分别计数。',
    description: '查看各应用的浏览量、访客数和流量来源。',
    range: '时间范围',
    environment: '环境',
    noProjects: '这个工作空间还没有应用。',
    missing: '此应用已不存在。',
    loading: '正在加载网站分析…',
    retry: '重新加载',
    forbidden: '你没有权限查看此分析数据。',
    failed: '无法加载网站分析。',
    unavailable: '网站分析暂不可用。',
    notRecorded: '分析存储尚未准备就绪，暂未记录网站流量。',
    sample: '预览数据',
    sampleHint: '这些数据是为当前应用生成的模拟数据。',
    views: '页面浏览量',
    visitors: '访客数',
    bounce: '跳出率',
    trends: '流量趋势',
    bounceHint: '仅浏览一个页面的会话所占比例。',
    noTraffic: '所选时间范围和环境内没有访问记录。',
    path: '热门页面',
    country: '主要访客国家或地区',
    device: '主要设备',
    referrer: '主要引荐来源',
    ranges: { '24h': '过去 24 小时', '7d': '过去 7 天', '30d': '过去 30 天', '90d': '过去 90 天', '12m': '过去 12 个月' },
    envs: { all: '所有环境', production: '生产环境', preview: '预览环境' },
    devices: { desktop: '桌面设备', mobile: '手机', tablet: '平板电脑' },
  },
}

function useWords() {
  const { i18n } = useTranslation()
  const locale = i18n.language?.startsWith('zh') ? 'zh-CN' : 'en'
  return { text: words[locale], locale }
}

export function SpaceAnalytics({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { text } = useWords()
  const form = useId()
  const [range, setRange] = useState<WebRange>(WEB_RANGE_DEFAULT)
  const [env, setEnv] = useState<WebEnv>('all')
  const space = view.current
  if (!space) return null
  return (
    <section className="space-y-5">
      <p className="text-sm text-muted-foreground">{project ? text.description : text.aggregate}</p>
      {!view.projects.length ? (
        <p className="text-sm text-muted-foreground">{text.noProjects}</p>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label htmlFor={form + '-range'} className="block text-xs font-medium">
                {text.range}
              </label>
              <Select
                value={range}
                onValueChange={(value) => {
                  if (isWebRange(value)) setRange(value)
                }}
              >
                <SelectTrigger id={form + '-range'} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WEB_RANGES.map(({ value }) => (
                    <SelectItem key={value} value={value}>
                      {text.ranges[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label htmlFor={form + '-env'} className="block text-xs font-medium">
                {text.environment}
              </label>
              <Select
                value={env}
                onValueChange={(value) => {
                  if (isWebEnv(value)) setEnv(value)
                }}
              >
                <SelectTrigger id={form + '-env'} className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WEB_ENVS.map(({ value }) => (
                    <SelectItem key={value} value={value}>
                      {text.envs[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <AnalyticsData key={[space.id, project?.id, range, env].join(':')} slug={space.slug} id={project?.id} range={range} env={env} />
        </div>
      )}
    </section>
  )
}

function AnalyticsData({ slug, id, range, env }: { slug: string; id?: string; range: WebRange; env: WebEnv }) {
  const { text, locale } = useWords()
  const [data, setData] = useState<SpaceAnalyticsResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    void spaceRequest<SpaceAnalyticsResult>('analytics', { slug, op: id ? 'read' : 'workspace', id, range, env }).then(
      (result) => {
        if (active) setData(result)
      },
      (issue: unknown) => {
        if (active) setError(issue instanceof Error ? issue.message : '')
      },
    )
    return () => {
      active = false
    }
  }, [slug, id, range, env, retry])

  if (error !== null) {
    const explanation =
      error === 'forbidden' ? text.forbidden : error === 'not_found' ? text.missing : error === 'unavailable' ? text.unavailable : text.failed
    return (
      <Panel>
        <PanelHeader
          title={<span role="alert">{explanation}</span>}
          actions={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setError(null)
                setRetry((attempts) => attempts + 1)
              }}
            >
              <RotateCcw />
              {text.retry}
            </Button>
          }
        />
      </Panel>
    )
  }
  if (!data)
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {text.loading}
      </p>
    )
  const stats = data.stats
  if (!stats) return <p className="text-sm text-muted-foreground">{text.noTraffic}</p>
  if (!stats.recorded)
    return (
      <Panel>
        <PanelHeader title={text.notRecorded} />
      </Panel>
    )

  const number = new Intl.NumberFormat(locale)
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const series = [
    { key: 'views', label: text.views, color: 'var(--series)' },
    { key: 'visitors', label: text.visitors, color: 'var(--tint-teal)' },
  ]
  const dimensions = ['path', 'country', 'device', 'referrer'] as const
  function rowLabel(key: string, dimension: (typeof dimensions)[number]) {
    if (dimension === 'country') return countryLabel(key, locale)
    if (dimension === 'device') return text.devices[key.toLowerCase() as keyof typeof text.devices] ?? key
    return key
  }

  return (
    <div className="space-y-5">
      {data.mode === 'preview' && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary">{text.sample}</Badge>
          {text.sampleHint}
        </p>
      )}
      <dl className="grid gap-3 sm:grid-cols-3">
        {[
          { title: text.views, value: number.format(stats.totals.views) },
          { title: text.visitors, value: number.format(stats.totals.visitors) },
          { title: text.bounce, value: stats.totals.bounce === null ? '—' : percent.format(stats.totals.bounce / 100), hint: text.bounceHint },
        ].map(({ title, value, hint }) => (
          <Panel key={title} className="space-y-1 p-4">
            <dt className="text-sm text-muted-foreground" title={hint}>
              {title}
            </dt>
            <dd className="tnum text-2xl font-semibold">{value}</dd>
          </Panel>
        ))}
      </dl>
      {stats.totals.views === 0 ? (
        <Panel>
          <PanelHeader title={text.noTraffic} />
        </Panel>
      ) : (
        <>
          <Panel>
            <PanelHeader title={text.trends} actions={<Legend series={series} />} />
            <div className="px-4 pb-4">
              <Lines
                label={text.trends}
                points={stats.series.map(({ t, views, visitors }) => ({ t, values: [views, visitors] }))}
                series={series}
                bucketMs={stats.bucketMs}
                format={(value) => number.format(value)}
              />
            </div>
          </Panel>
          <div className="grid gap-4 lg:grid-cols-2">
            {dimensions.map((dimension) => (
              <Panel key={dimension}>
                <PanelHeader title={text[dimension]} description={text.visitors} />
                <div className="px-3 pb-3">
                  <BarList
                    empty={text.noTraffic}
                    items={stats.lists[dimension]
                      .slice(0, 12)
                      .map(({ key, visitors }) => ({ key, label: rowLabel(key, dimension), value: visitors }))}
                  />
                </div>
              </Panel>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
