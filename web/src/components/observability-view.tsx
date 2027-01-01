import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { keepPreviousData, useQuery, useSuspenseQuery } from '#/lib/react-query'

import { q } from '#/lib/api'
import type { Range } from '#/lib/data/types'
import { bytes, compactFor, flag, ms, msFrom0, num, pct, rate } from '#/lib/format'
import { onServer, say } from '#/lib/place'
import { cn } from '#/lib/utils'
import { BarList, Legend, Lines, StackedColumns } from './charts'
import { LoadMore, Panel, PanelHeader } from './common'
import { ChartSkeleton } from './skeletons'
import { ProjectLogo } from './project-logo'
import { ProjectName } from './project-name'
import { countryLabel, ObsSkeleton } from './observability-tabs'

const makeStatusSeries = (t: TFunction) => [
  { key: 'ok', label: t('observe.okHttp'), color: 'var(--series)' },
  { key: 'client', label: '4xx', color: 'var(--warning)' },
  { key: 'server', label: '5xx', color: 'var(--error)' },
]

const LATENCY_SERIES = [
  { key: 'p50', label: 'p50', color: 'var(--muted-foreground)', dashed: true },
  { key: 'p75', label: 'p75', color: 'var(--tint-teal)' },
  { key: 'p95', label: 'p95', color: 'var(--series)' },
]

/** Projects or routes shown before "Load more". */
const TABLE_ROWS = 10

/** The Observability section's Overview tab: the window comes from the section (`ObsToolbar`). */
export function ObservabilityView({ project, range }: { project?: string; range: Range }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const statusSeries = makeStatusSeries(t)
  // The table's first rows only, so the panels under it stay in reach.
  const [all, setAll] = useState(false)
  // The first window's numbers come with the page (drawn on the server as they hydrate); a later window's load with the last ones shown.
  const [first] = useState(range)
  useSuspenseQuery(q.observability(project, first))
  useSuspenseQuery(q.starts(project, first))
  const { data, isFetching } = useQuery({ ...q.observability(project, range), placeholderData: keepPreviousData })
  if (!data) return <ObsSkeleton />
  const { obs } = data
  const errPct = obs.totals.requests ? (obs.totals.errors / obs.totals.requests) * 100 : 0
  const perSecond = obs.totals.requests / ((obs.series.length * obs.bucketMs) / 1000)

  return (
    <div className={cn('flex flex-col gap-4 transition-opacity', isFetching && 'opacity-80')}>
      <div className="grid gap-4 lg:grid-cols-2">
        <MetricCard title={t('observe.requests')} value={compact(obs.totals.requests)} sub={t('observe.requestsCpu', { rate: perSecond.toFixed(2), cpu: obs.totals.cpuMs })} legend={<Legend series={statusSeries} />}>
          <StackedColumns format={compact} unit={t('observe.requestUnit')} points={obs.series.map((s) => ({ t: s.t, values: [s.ok, s.client, s.server] }))} series={statusSeries} bucketMs={obs.bucketMs} height={200} />
        </MetricCard>
        <MetricCard title={t('projects.serverErrors')} value={rate(errPct)} sub={t('observe.requestsAnswered5xx', { count: obs.totals.errors, shown: num(obs.totals.errors) })} tone={errPct >= 1 ? 'error' : undefined}>
          <StackedColumns format={compact}
            points={obs.series.map((s) => ({ t: s.t, values: [s.server] }))}
            series={[{ key: 'server', label: '5xx', color: 'var(--error)' }]}
            bucketMs={obs.bucketMs}
            height={200}
            unit={t('observe.responses5xx')}
          />
        </MetricCard>
        <MetricCard title={t('observe.duration')} value={ms(obs.totals.p75Ms)} sub={t('observe.durationBreakdown', { p95: ms(obs.totals.p95Ms), p50: ms(obs.totals.p50Ms) })} legend={<Legend series={LATENCY_SERIES} />}>
          <Lines points={obs.series.map((s) => ({ t: s.t, values: [s.p50, s.p75, s.p95] }))} series={LATENCY_SERIES} bucketMs={obs.bucketMs} format={msFrom0} label={t('observe.latencyPercentiles')} height={200} />
        </MetricCard>
        <ColdStarts project={project} range={range} />
      </div>

      <Panel className="overflow-hidden">
        <PanelHeader title={project ? t('observe.routes') : t('nav.projects')} description={project ? t('observe.byRouteTemplate') : t('observe.busiestFirst')} />
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="py-2.5 pr-3 pl-5 font-medium">{project ? t('observe.route') : t('projects.project')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('observe.requests')}</th>
                <th className="px-3 py-2 text-right font-medium">5xx</th>
                <th className="px-3 py-2 text-right font-medium">p95</th>
                <th className="px-3 py-2 text-right font-medium">CPU</th>
                <th className="px-3 py-2 pr-5 text-right font-medium">{t('observe.sent')}</th>
              </tr>
            </thead>
            <tbody>
              {(all ? obs.routes : obs.routes.slice(0, TABLE_ROWS)).map((r) => {
                const e = r.requests ? (r.errors / r.requests) * 100 : 0
                const name = r.route
                return (
                  <tr key={r.route} className="border-b last:border-b-0 hover:bg-muted/60">
                    <td className="py-2 pr-3 pl-5">
                      {project ? (
                        <span className="font-mono text-xs">{r.route}</span>
                      ) : name === '' ? (
                        // Asked for by a name or an address that no app here has.
                        <span className="text-muted-foreground">{t('observe.noProject')}</span>
                      ) : (
                        <Link to="/projects/$project/observability" params={{ project: name }} className="flex w-fit items-center gap-2.5 font-medium hover:underline">
                          <ProjectLogo name={name} className="size-6" />
                          <ProjectName id={name} />
                        </Link>
                      )}
                    </td>
                    <td className="tnum px-3 py-2 text-right font-medium">{num(r.requests)}</td>
                    <td className={cn('tnum px-3 py-2 text-right', e >= 1 ? 'font-medium text-error' : 'text-muted-foreground')}>{rate(e)}</td>
                    <td className="tnum px-3 py-2 text-right text-muted-foreground">{ms(r.p95Ms)}</td>
                    <td className="tnum px-3 py-2 text-right text-muted-foreground">{r.cpuMs} ms</td>
                    <td className="tnum px-3 py-2 pr-5 text-right text-muted-foreground">{bytes(r.bytesOut)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!all && <LoadMore className="border-t py-3" shown={Math.min(TABLE_ROWS, obs.routes.length)} total={obs.routes.length} onMore={() => setAll(true)} />}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel>
          <PanelHeader title={t('observe.countries')} />
          <div className="p-2">
            <BarList format={compact}
              items={obs.countries.slice(0, 8).map((c) => ({
                key: c.key,
                label: (
                  <span className="flex items-center gap-2">
                    <span aria-hidden>{flag(c.key)}</span>
                    {countryLabel(c.key, i18n.language)}
                  </span>
                ),
                value: c.value,
              }))}
            />
          </div>
        </Panel>
        {!onServer && (
          <Panel>
            <PanelHeader title={t('observe.regions')} description={t('observe.whereFunctionsRan')} />
            <div className="p-2">
              <BarList format={compact} items={obs.regions.map((s) => ({ key: s.key, label: <span className="font-mono text-xs">{s.label}</span>, value: s.value }))} />
            </div>
          </Panel>
        )}
        <Panel>
          <PanelHeader title={t('observe.externalApis')} description={t('observe.externalHosts')} />
          <div className="p-2">
            <BarList format={compact} items={obs.outgoing.map((o) => ({ key: o.key, label: o.label, value: o.value, extra: `p95 ${ms(o.p95Ms)}` }))} />
          </div>
        </Panel>
      </div>
    </div>
  )
}

/**
 * Requests that waited for a new environment (`requests.start = 'cold'`: the
 * worker they got was started while they waited), out of the requests a
 * function answered, and how long they waited. Some came while their
 * environment was already starting, so they waited less than its whole start.
 * The project overview's figure is the same count (`observability`'s totals).
 * Keep-warm shows here as fewer cold starts, a faster server as shorter waits.
 */
function ColdStarts({ project, range }: { project?: string; range: Range }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const { data } = useQuery({ ...q.starts(project, range), placeholderData: keepPreviousData })
  const s = data?.starts
  if (!s) {
    return (
      <Panel className="min-w-0 p-5">
        <ChartSkeleton height={200} />
      </Panel>
    )
  }
  const ran = s.totals.warm + s.totals.thaw + s.totals.cold
  const share = ran ? (s.totals.cold / ran) * 100 : 0
  return (
    <MetricCard
      title={say(t('observe.coldStarts'), t('observe.waitedForApp'))}
      value={ran ? pct(share, share && share < 0.1 ? 2 : 1) : '—'}
      sub={
        s.totals.cold
          ? t(onServer ? 'observe.appWaitBreakdown' : 'observe.functionWaitBreakdown', { cold: num(s.totals.cold), total: compact(ran), p50: ms(s.totals.coldP50Ms), p95: ms(s.totals.coldP95Ms) })
          : say(t('observe.noNewWorkerWait'), t('observe.appAlreadyAvailable'))
      }
    >
      <StackedColumns format={compact}
        points={s.series.map((p) => ({ t: p.t, values: [p.cold] }))}
        series={[{ key: 'cold', label: say(t('observe.coldStarts'), t('observe.waitedForStart')), color: 'var(--series)' }]}
        bucketMs={s.bucketMs}
        height={200}
        unit={t(onServer ? 'observe.waitedRequestUnit' : 'observe.coldStartUnit')}
      />
    </MetricCard>
  )
}

function MetricCard({ title, value, sub, legend, tone, children }: { title: string; value: string; sub: string; legend?: ReactNode; tone?: 'error'; children: ReactNode }) {
  return (
    <Panel className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-4">
        <div className="min-w-0">
          <h2 className="title">{title}</h2>
          <p className={cn('display mt-2 text-3xl leading-none', tone === 'error' && 'text-error')}>{value}</p>
          <p className="mt-1.5 text-xs text-muted-foreground">{sub}</p>
        </div>
        {legend}
      </div>
      <div className="px-4 pt-4 pb-3">{children}</div>
    </Panel>
  )
}
