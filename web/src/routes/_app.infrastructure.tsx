import messages from '#/i18n/modules/metrics.json'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '#/lib/react-query'
import { Activity, Gauge, LayoutGrid } from 'lucide-react'

import { Lines } from '#/components/charts'
import { Meter, Page, PageHeader, Panel, PanelHeader } from '#/components/common'
import { CapacityTab } from '#/components/infra-capacity'
import { TrafficTab, metricDuration } from '#/components/infra-traffic'
import { Dot } from '#/components/status'
import { Badge } from '#/components/ui/badge'
import { q } from '#/lib/api'
import type { Infrastructure, Router } from '#/lib/data/types'
import { day, num, useNow } from '#/lib/format'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'
import { ChartPanelSkeleton, PageSkeleton, PanelSkeleton, StatsSkeleton } from '#/components/skeletons'

/** The page's tabs: the parts and their state, requests as they happen, and room to grow. */
const TABS = [
  { value: 'overview', label: 'nav.overview', icon: LayoutGrid },
  { value: 'traffic', label: 'metrics.liveTraffic', icon: Activity },
  { value: 'capacity', label: 'metrics.capacityUpgrades', icon: Gauge },
] as const
type Tab = (typeof TABS)[number]['value']
type Search = { tab?: Exclude<Tab, 'overview'> }

export const Route = createFileRoute('/_app/infrastructure')({
  // What only an install on AWS has.
  beforeLoad: () => {
    if (onServer) throw redirect({ to: '/usage' })
  },
  validateSearch: (search: Record<string, unknown>): Search => (search.tab === 'traffic' || search.tab === 'capacity' ? { tab: search.tab } : {}),
  loaderDeps: ({ search }) => ({ tab: search.tab }),
  loader: ({ context, deps }) => {
    void context.queryClient.prefetchQuery(q.infrastructure())
    if (deps.tab === 'traffic') void context.queryClient.prefetchQuery(q.traffic())
  },
  pendingComponent: InfrastructurePending,
  head: ({ matches }) => ({
    meta: [{ title: messages.infrastructurePageTitle[(matches[0]?.loaderData as { locale?: string } | undefined)?.locale === 'zh-CN' ? 1 : 0] }],
  }),
  component: InfrastructurePage,
})

function InfrastructurePage() {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.infrastructure())
  const search = Route.useSearch()
  const tab: Tab = search.tab ?? 'overview'
  return (
    <Page>
      <PageHeader title={t('nav.infrastructure')} description={t('metrics.infraDescription')} />
      <nav aria-label={t('nav.infrastructure')} className="scroll-thin -mx-1 mb-6 flex gap-1 overflow-x-auto border-b px-1">
        {TABS.map((entry) => (
          <Link
            key={entry.value}
            to="/infrastructure"
            search={{ tab: entry.value === 'overview' ? undefined : entry.value }}
            replace
            className={cn(
              'relative -mb-px inline-flex h-10 shrink-0 items-center gap-2 rounded-t-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground [&_svg]:size-4',
              'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-signal after:opacity-0 after:transition-opacity',
              tab === entry.value && 'text-foreground after:opacity-100',
            )}
          >
            <entry.icon />
            {t(entry.label)}
            {entry.value === 'traffic' && <span className="dot dot-pulse size-1.5 text-success" aria-hidden />}
          </Link>
        ))}
      </nav>
      {tab === 'overview' && <OverviewTab infra={data.infra} serverNow={data.now} />}
      {tab === 'traffic' && <LiveTraffic infra={data.infra} />}
      {tab === 'capacity' && <CapacityTab infra={data.infra} />}
    </Page>
  )
}

function LiveTraffic({ infra }: { infra: Infrastructure }) {
  const { data } = useQuery(q.traffic())
  const now = useNow(data?.now ?? Date.now(), 1_000)
  return <TrafficTab infra={infra} traffic={data?.traffic} now={now} />
}

function OverviewTab({ infra, serverNow }: { infra: Infrastructure; serverNow: number }) {
  const { t, i18n } = useTranslation()
  const now = useNow(serverNow, 30_000)
  const healthCheck = /^(.*?) every (\d+) s$/.exec(infra.accelerator.healthCheck)
  return (
      <div className="flex flex-col gap-6">
      <Panel>
        <PanelHeader title={t('metrics.frontDoor')} description={t('metrics.frontDoorDesc')} actions={<Badge variant="secondary" className="bg-success-soft text-success">{t('metrics.deployed')}</Badge>} />
        <div className="grid gap-5 p-5 sm:grid-cols-2 lg:grid-cols-4">
          <KV k={t('metrics.anycast')} v={infra.accelerator.ips.map((ip) => <span key={ip} className="block font-mono text-sm">{ip}</span>)} />
          <KV k={t('metrics.listeners')} v={infra.accelerator.ports} />
          <KV k={t('metrics.healthCheck')} v={healthCheck ? t('metrics.healthCheckInterval', { endpoint: healthCheck[1], seconds: healthCheck[2] }) : infra.accelerator.healthCheck} />
          <KV
            k={t('metrics.trafficDials')}
            v={infra.routers.map((r) => (
              <span key={r.region} className="flex items-center justify-between gap-3">
                <span className="font-mono text-xs">{r.region}</span>
                <span className="tnum">{r.dial}%</span>
              </span>
            ))}
          />
        </div>
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        {infra.routers.map((r) => (
          <RouterPlate key={r.region} r={r} />
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel>
          <PanelHeader title={t('metrics.functions')} description={t('metrics.functionLimitsDesc')} />
          <div className="flex flex-col divide-y divide-border/60">
            {infra.lambda.map((l) => (
              <div key={l.region} className="flex flex-col gap-3.5 p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-mono text-sm text-foreground">{l.region}</span>
                  <span className="text-xs text-muted-foreground">
                    {l.functions === 1 ? t('metrics.functionDeployedOne', { count: num(l.functions) }) : t('metrics.functionDeployedMany', { count: num(l.functions) })}
                  </span>
                </div>
                <div>
                  <div className="mb-1.5 flex items-baseline justify-between text-sm">
                    <span className="text-muted-foreground">{t('metrics.runningNow')}</span>
                    <span className="tnum text-foreground">
                      {t('usage.used', { used: num(l.concurrencyNow), total: num(l.limit) })}
                    </span>
                  </div>
                  <Meter value={l.concurrencyNow} max={l.limit} />
                </div>
                <div>
                  <div className="mb-1.5 flex items-baseline justify-between text-sm">
                    <span className="text-muted-foreground">{t('metrics.peakDay')}</span>
                    <span className="tnum text-foreground">
                      {t('usage.used', { used: num(l.concurrencyPeak24h), total: num(l.limit) })}
                    </span>
                  </div>
                  <Meter value={l.concurrencyPeak24h} max={l.limit} tone={l.concurrencyPeak24h > l.limit * 0.7 ? 'warning' : 'chart'} />
                </div>
              </div>
            ))}
            {infra.lambda.length === 0 && <p className="p-5 text-sm text-muted-foreground">{t('metrics.limitsUnavailable')}</p>}
            <p className="px-5 py-3.5 text-xs leading-relaxed text-muted-foreground">
              {t('metrics.functionLimitsHint')}
            </p>
          </div>
        </Panel>
        <Panel>
          <PanelHeader
            title={t('nav.analytics')}
            description={t('metrics.logsAndMetrics')}
            actions={
              !infra.analytics.ok ? (
                <Badge variant="secondary" className="bg-error-soft text-error">{t('metrics.noAnswer')}</Badge>
              ) : infra.analytics.lagS != null && infra.analytics.lagS > 60 ? (
                <Badge variant="secondary" className="bg-warning-soft text-warning">{t('metrics.lagging')}</Badge>
              ) : (
                <Badge variant="secondary" className="bg-success-soft text-success">{t('metrics.healthy')}</Badge>
              )
            }
          />
          {infra.analytics.ok ? (
            <div className="flex flex-col gap-4 p-5">
              <div className="grid grid-cols-2 gap-4">
                <KV k={t('metrics.database')} v={infra.analytics.version} />
                <KV k={t('metrics.totalRows')} v={num(infra.analytics.totalRows)} />
                <KV k={t('metrics.delay')} v={infra.analytics.lagS == null ? t('metrics.noRequestsHour') : t('metrics.secondsValue', { amount: infra.analytics.lagS.toFixed(1) })} />
                <KV k={t('metrics.stored')} v={`${infra.analytics.storedGb.toFixed(2)} GB`} />
              </div>
              <div>
                <div className="mb-1.5 flex items-baseline justify-between text-sm">
                  <span className="text-muted-foreground">{t('usage.disk')}</span>
                  <span className="tnum text-foreground">
                    {t('usage.used', { used: infra.analytics.diskUsedGb.toFixed(1), total: `${infra.analytics.diskGb.toFixed(0)} GB` })}
                  </span>
                </div>
                <Meter value={infra.analytics.diskUsedGb} max={infra.analytics.diskGb} tone={infra.analytics.diskUsedGb > infra.analytics.diskGb * 0.8 ? 'warning' : 'chart'} />
              </div>
            </div>
          ) : (
            <p className="p-5 text-sm leading-relaxed text-muted-foreground">{t('metrics.analyticsUnavailable')}</p>
          )}
        </Panel>
        <Panel>
          <PanelHeader title={t('metrics.certificates')} description={t('metrics.certificatesDesc', { count: infra.certificates.length })} />
          <ul className="scroll-thin flex max-h-72 flex-col gap-3 overflow-y-auto p-5">
            {infra.certificates.map((c) => {
              const days = Math.round((c.expiresAt - now) / 86_400_000)
              return (
                <li key={c.name} className="flex items-start gap-3">
                  <Dot className={days < 14 ? 'mt-1.5 text-warning' : 'mt-1.5 text-success'} />
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-sm text-foreground">{c.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {t('metrics.certificateExpiry', { issuer: c.issuer, date: day(c.expiresAt, i18n.language), remaining: new Intl.NumberFormat(i18n.language, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(days) })}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
        </Panel>
      </div>
      </div>
  )
}

function RouterPlate({ r }: { r: Router }) {
  const { t, i18n } = useTranslation()
  return (
    <Panel>
      <PanelHeader
        title={
          <span className="flex items-center gap-2.5">
            <Dot className={r.healthy ? 'text-success' : 'text-error'} />
            {t('metrics.routerRegion', { region: r.region })}
          </span>
        }
        description={[r.instance, r.type, r.ip, r.uptimeS ? t('metrics.uptime', { duration: metricDuration(Math.round(r.uptimeS), i18n.language) }) : ''].filter(Boolean).join(', ')}
        actions={<Badge variant="outline" className="font-normal">{r.color === 'blue' ? t('metrics.blueLive') : t('metrics.greenLive')}</Badge>}
      />
      <div className="grid grid-cols-2 gap-5 px-5 pt-4 sm:grid-cols-4">
        <KV k={t('projects.requests')} v={r.rps.toFixed(2) + t('metrics.perSecondSuffix')} />
        <KV k="CPU" v={`${r.cpuPct.toFixed(1)}%`} />
        <KV k={t('usage.memory')} v={`${r.memPct.toFixed(0)}%`} />
        <KV k={t('metrics.load')} v={r.load.map((x) => x.toFixed(2)).join('  ')} />
        <KV k={t('metrics.tcpConnections')} v={num(r.tunnels)} />
        <KV k={t('usage.disk')} v={r.diskPct != null ? t('metrics.percentUsed', { percent: r.diskPct.toFixed(0) }) : '—'} />
        <KV k={t('metrics.network')} v={r.netInMbps != null ? t('metrics.networkInOut', { incoming: r.netInMbps.toFixed(2), outgoing: (r.netOutMbps ?? 0).toFixed(2) }) : '—'} />
        <KV k={t('metrics.trafficDial')} v={`${r.dial}%`} />
      </div>
      <div className="px-4 pt-4">
        <p className="px-1 pb-1 text-xs text-muted-foreground">{t('metrics.cpuHour')}</p>
        <Lines
          points={r.series.map((s) => ({ t: s.t, values: [s.cpu] }))}
          series={[{ key: 'cpu', label: 'CPU', color: 'var(--series)' }]}
          bucketMs={60_000}
          format={(v) => `${Math.round(v)}%`}
          height={150}
          label={t('metrics.cpuRouterChart')}
        />
      </div>
      <div className="border-t border-border/60 px-5 py-3">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="py-1 text-left font-medium">{t('metrics.service')}</th>
              <th className="py-1 text-right font-medium">CPU</th>
              <th className="py-1 text-right font-medium">{t('usage.memory')}</th>
            </tr>
          </thead>
          <tbody>
            {r.services.map((s) => (
              <tr key={s.name}>
                <td className="py-1 font-mono text-xs text-foreground">{s.name}</td>
                <td className="tnum py-1 text-right text-foreground/80">{s.cpuPct.toFixed(1)}%</td>
                <td className="tnum py-1 text-right text-foreground/80">{Math.round(s.memMb)} MB</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}

function KV({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-xs text-muted-foreground">{k}</p>
      <div className="text-sm text-foreground">{v}</div>
    </div>
  )
}

function InfrastructurePending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.infrastructure')} description={t('metrics.infraDescription')}>
      <div className="flex flex-col gap-6">
        <div className="rounded-2xl bg-card shadow-card p-5">
          <StatsSkeleton />
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <ChartPanelSkeleton height={160} />
          <ChartPanelSkeleton height={160} />
        </div>
        <PanelSkeleton rows={4} header />
      </div>
    </PageSkeleton>
  )
}
