import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { keepPreviousData, useQuery, useSuspenseQuery } from '#/lib/react-query'

import { q } from '#/lib/api'
import type { Range } from '#/lib/data/types'
import type { StartStats } from '#/lib/next'
import { compactFor, ms, msFrom0, num, pct, rate } from '#/lib/format'
import { cn } from '#/lib/utils'
import { onServer, say } from '#/lib/place'
import { Legend, Lines, StackedColumns } from './charts'
import { Panel, PanelHeader } from './common'
import { ChartSkeleton } from './skeletons'
import { ChartCard, ObsEmpty, ObsSkeleton, ProjectCell, StatStrip, TD, TH, TR, TablePanel, shareOf, useFirstRows } from './observability-tabs'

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

const makeStartSeries = (t: TFunction) => [
  { key: 'warm', label: say(t('observe.warm'), t('observe.running')), color: 'var(--baseline)' },
  { key: 'thaw', label: say(t('observe.quickStart'), t('observe.woken')), color: 'var(--tint-teal)' },
  { key: 'cold', label: say(t('observe.coldStart'), t('observe.started')), color: 'var(--series)' },
]

const COLD_SERIES = [
  { key: 'p50', label: 'p50', color: 'var(--muted-foreground)', dashed: true },
  { key: 'p95', label: 'p95', color: 'var(--series)' },
]

/** Percent with two decimals when it is under 0.1 but not none. */
const small = (v: number) => pct(v, v && v < 0.1 ? 2 : 1)

/**
 * The requests a function answered: how many and how they ended, how long
 * they took, what they used, how they got their worker, and by route (a
 * project's) or by project.
 */
export function FunctionsTab({ project, range }: { project?: string; range: Range }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const statusSeries = makeStatusSeries(t)
  // The first window's numbers come with the page (drawn on the server as they hydrate); a later window's load with the last ones shown.
  const [first] = useState(range)
  useSuspenseQuery(q.functionStats(project, first))
  useSuspenseQuery(q.starts(project, first))
  const { data, isFetching } = useQuery({ ...q.functionStats(project, range), placeholderData: keepPreviousData })
  const starts = useQuery({ ...q.starts(project, range), placeholderData: keepPreviousData })
  const table = useFirstRows(data?.stats.routes ?? [])
  if (!data) return <ObsSkeleton />
  const f = data.stats
  const totals = f.totals
  const s = starts.data?.starts
  const ran = s ? s.totals.warm + s.totals.thaw + s.totals.cold : 0
  const errPct = shareOf(totals.errors, totals.requests)
  if (!totals.requests) return <ObsEmpty>{say(t('observe.noFunctionRequests'), t('observe.noAppRequests'))}</ObsEmpty>
  return (
    <div className={cn('flex flex-col gap-4 transition-opacity', isFetching && 'opacity-80')}>
      <StatStrip
        items={[
          { label: say(t('observe.functionRequests'), t('observe.appRequests')), value: compact(totals.requests), sub: t('observe.answered5xxRate', { rate: rate(errPct) }), tone: errPct >= 1 ? 'error' : undefined },
          { label: t('observe.durationP75'), value: ms(totals.p75Ms), sub: `p95 ${ms(totals.p95Ms)} · p50 ${ms(totals.p50Ms)}` },
          { label: t('observe.firstByteTime'), value: totals.ttfbP75Ms != null ? ms(totals.ttfbP75Ms) : '—', sub: 'p75' },
          { label: 'CPU', value: totals.cpuP75Ms != null ? `${totals.cpuP75Ms} ms` : '—', sub: t('observe.p75PerRequest'), title: say(t('observe.workerOnly'), t('observe.oneRequestOnly')) },
          { label: t('observe.memory'), value: totals.memoryMb != null ? `${num(totals.memoryMb)} MB` : '—', sub: totals.configuredMb ? t(onServer ? 'observe.avgMemoryCap' : 'observe.avgMemory', { memory: num(totals.configuredMb) }) : t('observe.avgAtResponse') },
          { label: say(t('observe.coldStarts'), t('observe.waitedForStart')), value: s ? (ran ? small(shareOf(s.totals.cold, ran)) : '—') : '…', sub: s ? t('observe.requestCount', { count: s.totals.cold, shown: num(s.totals.cold) }) : ' ' },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title={say(t('observe.functionRequests'), t('observe.appRequests'))} description={t('observe.byAnswer')} legend={<Legend series={statusSeries} />}>
          <StackedColumns format={compact} unit={t('observe.requestUnit')} points={f.series.map((p) => ({ t: p.t, values: [p.ok, p.client, p.server] }))} series={statusSeries} bucketMs={f.bucketMs} height={200} />
        </ChartCard>
        <ChartCard title={t('observe.duration')} description={say(t('observe.functionLatencyScope'), t('observe.appLatencyScope'))} legend={<Legend series={LATENCY_SERIES} />}>
          <Lines points={f.series.map((p) => ({ t: p.t, values: [p.p50, p.p75, p.p95] }))} series={LATENCY_SERIES} bucketMs={f.bucketMs} format={msFrom0} label={say(t('observe.functionDurationPercentiles'), t('observe.durationPercentiles'))} height={200} />
        </ChartCard>
      </div>
      <WorkerStarts s={s} />
      <TablePanel
        title={project ? t('observe.routes') : t('nav.projects')}
        description={project ? t('observe.routesBusiest') : t('observe.busiestFirst')}
        head={
          <>
            <th className={TH}>{project ? t('observe.route') : t('projects.project')}</th>
            <th className={TH}>{t('observe.requests')}</th>
            <th className={TH}>5xx</th>
            <th className={TH}>p75</th>
            <th className={TH}>CPU p75</th>
            <th className={TH}>{t('observe.memory')}</th>
            <th className={TH}>{say(t('observe.coldStarts'), t('observe.started'))}</th>
          </>
        }
        minWidth={720}
        footer={table.footer}
      >
        {table.shown.map((r) => {
          const e = shareOf(r.errors, r.requests)
          return (
            <tr key={r.key} className={TR}>
              <td className={TD}>{project ? <span className="font-mono text-xs">{r.key}</span> : <ProjectCell name={r.key} tab="functions" />}</td>
              <td className={cn(TD, 'font-medium text-foreground')}>{num(r.requests)}</td>
              <td className={cn(TD, e >= 1 && 'font-medium text-error')}>{rate(e)}</td>
              <td className={TD}>{ms(r.p75Ms)}</td>
              <td className={TD}>{r.cpuP75Ms != null ? `${r.cpuP75Ms} ms` : '—'}</td>
              <td className={TD}>{r.memoryMb != null ? `${num(r.memoryMb)} MB` : '—'}</td>
              <td className={TD}>{r.cold ? num(r.cold) : '—'}</td>
            </tr>
          )
        })}
      </TablePanel>
    </div>
  )
}

/**
 * How the requests a function answered got their worker (`requests.start`):
 * one already running (warm), a ready environment woken for it (a quick
 * start), or a new environment started while it waited (a cold start), with
 * how long the cold ones waited, and the environments started in the window.
 */
function WorkerStarts({ s }: { s: StartStats | undefined }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const startSeries = makeStartSeries(t)
  if (!s) {
    return (
      <Panel className="p-5">
        <ChartSkeleton height={180} />
      </Panel>
    )
  }
  const all = s.totals.warm + s.totals.thaw + s.totals.cold
  const share = (n: number) => (all ? small(shareOf(n, all)) : '—')
  const cold = s.series.some((p) => p.cold > 0)
  const env = s.environments
  return (
    <Panel className="min-w-0 overflow-hidden">
      <PanelHeader
        title={say(t('observe.workerStartHeading'), t('observe.appStartHeading'))}
        description={say(
          t('observe.workerStateHint'),
          t('observe.appStateHint'),
        )}
      />
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-b px-5 py-4 sm:grid-cols-3 md:grid-cols-5">
        <Tile label={say(t('observe.warm'), t('observe.running'))} value={share(s.totals.warm)} sub={t('observe.requestCount', { count: s.totals.warm, shown: compact(s.totals.warm) })} color="var(--baseline)" />
        <Tile label={say(t('observe.quickStart'), t('observe.woken'))} value={share(s.totals.thaw)} sub={t('observe.requestCount', { count: s.totals.thaw, shown: compact(s.totals.thaw) })} color="var(--tint-teal)" />
        <Tile label={say(t('observe.coldStart'), t('observe.started'))} value={share(s.totals.cold)} sub={t('observe.requestCount', { count: s.totals.cold, shown: compact(s.totals.cold) })} color="var(--series)" />
        <Tile label={say(t('observe.coldStartWait'), t('observe.waitForStart'))} value={s.totals.cold ? ms(s.totals.coldP50Ms) : '—'} sub={s.totals.cold ? `p50 · p95 ${ms(s.totals.coldP95Ms)}` : t('observe.noneInWindow')} />
        <Tile
          label={say(t('observe.newEnvironments'), t('observe.copiesStarted'))}
          value={env ? compact(env.started) : '—'}
          sub={env ? (env.started ? t('observe.workerReadyTime', { ready: ms(env.readyP50Ms), start: ms(env.appStartMs) }) : t('observe.noneStarted')) : t('observe.notRead')}
          title={say(
            t('observe.environmentCountHint'),
            t('observe.copyCountHint'),
          )}
        />
      </div>
      <div className="grid lg:grid-cols-2">
        <div className="min-w-0 px-4 pt-4 pb-3 lg:border-r">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-xs font-medium text-muted-foreground">{say(t('observe.requestsByWorker'), t('observe.requestsByAppState'))}</p>
            <Legend series={startSeries} />
          </div>
          <StackedColumns format={compact} unit={t('observe.requestUnit')} points={s.series.map((p) => ({ t: p.t, values: [p.warm, p.thaw, p.cold] }))} series={startSeries} bucketMs={s.bucketMs} height={180} />
        </div>
        <div className="min-w-0 border-t px-4 pt-4 pb-3 lg:border-t-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
            <p className="text-xs font-medium text-muted-foreground">{say(t('observe.coldWaitHeading'), t('observe.appWaitHeading'))}</p>
            <Legend series={COLD_SERIES} />
          </div>
          {cold ? (
            <Lines points={s.series.map((p) => ({ t: p.t, values: [p.coldP50Ms, p.coldP95Ms] }))} series={COLD_SERIES} bucketMs={s.bucketMs} format={msFrom0} label={say(t('observe.coldWaitPercentiles'), t('observe.appWaitPercentiles'))} height={180} />
          ) : (
            <p className="flex h-[180px] items-center justify-center text-sm text-muted-foreground">{say(t('observe.noColdStarts'), t('observe.noStartWaits'))}</p>
          )}
        </div>
      </div>
    </Panel>
  )
}

function Tile({ label, value, sub, color, title }: { label: string; value: string; sub: string; color?: string; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        {color && <span className="size-2 rounded-[2px]" style={{ background: color }} />}
        {label}
      </p>
      <p className="display mt-1.5 text-2xl leading-none">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{sub}</p>
    </div>
  )
}
