import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { keepPreviousData, useQuery, useSuspenseQuery } from '#/lib/react-query'

import { q } from '#/lib/api'
import type { Range } from '#/lib/data/types'
import { bytes, compactFor, ms, msFrom0, num, rate } from '#/lib/format'
import { cn } from '#/lib/utils'
import { Legend, Lines, StackedColumns } from './charts'
import { ChartCard, ObsEmpty, ObsSkeleton, StatStrip, TD, TH, TR, TablePanel, shareOf, useFirstRows } from './observability-tabs'

const makeCallSeries = (t: TFunction) => [
  { key: 'ok', label: t('observe.answered'), color: 'var(--series)' },
  { key: 'failed', label: t('observe.failed'), color: 'var(--error)' },
]

const LATENCY_SERIES = [
  { key: 'p50', label: 'p50', color: 'var(--muted-foreground)', dashed: true },
  { key: 'p95', label: 'p95', color: 'var(--series)' },
]

/**
 * The calls the apps made to other services, as the runtime reported them:
 * how many and how many failed (no answer, or a 4xx or 5xx), how long they
 * took, by host and by path.
 */
export function ExternalTab({ project, range }: { project?: string; range: Range }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const callSeries = makeCallSeries(t)
  // The first window's numbers come with the page (drawn on the server as they hydrate); a later window's load with the last ones shown.
  const [first] = useState(range)
  useSuspenseQuery(q.externalStats(project, first))
  const { data, isFetching } = useQuery({ ...q.externalStats(project, range), placeholderData: keepPreviousData })
  const table = useFirstRows(data?.stats.paths ?? [])
  if (!data) return <ObsSkeleton />
  const x = data.stats
  const totals = x.totals
  if (!totals.calls) return <ObsEmpty>{t(project ? 'observe.noOutgoingCalls' : 'observe.noTeamOutgoingCalls')}</ObsEmpty>
  const failPct = shareOf(totals.failed, totals.calls)
  const slowest = x.hosts.filter((h) => h.calls >= totals.calls / 100).sort((a, b) => b.p95Ms - a.p95Ms)[0]
  return (
    <div className={cn('flex flex-col gap-4 transition-opacity', isFetching && 'opacity-80')}>
      <StatStrip
        items={[
          { label: t('observe.calls'), value: compact(totals.calls), sub: t('observe.hostsCalled', { count: x.hosts.length, shown: num(x.hosts.length) + (x.hosts.length === 25 ? '+' : '') }) },
          { label: t('observe.failed'), value: rate(failPct), sub: t('observe.callCount', { count: totals.failed, shown: num(totals.failed) }), tone: failPct >= 5 ? 'error' : undefined, title: t('observe.failedCallHint') },
          { label: t('observe.duration'), value: ms(totals.p50Ms), sub: `p50 · p95 ${ms(totals.p95Ms)}` },
          { label: t('observe.slowestHost'), value: <span className="block truncate text-base">{slowest?.host ?? '—'}</span>, sub: slowest ? `p95 ${ms(slowest.p95Ms)}` : undefined, title: t('observe.frequentlyCalledHost') },
          { label: t('observe.dataReceived'), value: bytes(totals.bytes), sub: t('observe.answerBodies') },
          { label: t('observe.busiestHost'), value: <span className="block truncate text-base">{x.hosts[0]?.host ?? '—'}</span>, sub: x.hosts[0] ? t('observe.callCount', { count: x.hosts[0].calls, shown: compact(x.hosts[0].calls) }) : undefined },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title={t('observe.calls')} description={t('observe.callOutcomes')} legend={<Legend series={callSeries} />}>
          <StackedColumns format={compact} unit={t('observe.callUnit')} points={x.series.map((p) => ({ t: p.t, values: [p.ok, p.failed] }))} series={callSeries} bucketMs={x.bucketMs} height={200} />
        </ChartCard>
        <ChartCard title={t('observe.duration')} description={t('observe.untilAnswerEnds')} legend={<Legend series={LATENCY_SERIES} />}>
          <Lines points={x.series.map((p) => ({ t: p.t, values: [p.p50, p.p95] }))} series={LATENCY_SERIES} bucketMs={x.bucketMs} format={msFrom0} label={t('observe.callDurationPercentiles')} height={200} />
        </ChartCard>
      </div>
      <TablePanel
        title={t('observe.hosts')}
        description={t('observe.busiestFirst')}
        head={
          <>
            <th className={TH}>{t('observe.host')}</th>
            <th className={TH}>{t('observe.calls')}</th>
            <th className={TH}>{t('observe.failed')}</th>
            <th className={TH}>p50</th>
            <th className={TH}>p95</th>
            <th className={TH}>{t('observe.received')}</th>
          </>
        }
      >
        {x.hosts.map((h) => {
          const f = shareOf(h.failed, h.calls)
          return (
            <tr key={h.host} className={TR}>
              <td className={TD}>
                <span className="font-mono text-xs">{h.host}</span>
              </td>
              <td className={cn(TD, 'font-medium text-foreground')}>{num(h.calls)}</td>
              <td className={cn(TD, f >= 5 && 'font-medium text-error')}>{rate(f)}</td>
              <td className={TD}>{ms(h.p50Ms)}</td>
              <td className={TD}>{ms(h.p95Ms)}</td>
              <td className={TD}>{bytes(h.bytes)}</td>
            </tr>
          )
        })}
      </TablePanel>
      <TablePanel
        title={t('observe.busiestPaths')}
        description={t('observe.pathsWithoutQueries')}
        footer={table.footer}
        head={
          <>
            <th className={TH}>{t('observe.call')}</th>
            <th className={TH}>{t('observe.calls')}</th>
            <th className={TH}>{t('observe.failed')}</th>
            <th className={TH}>p50</th>
            <th className={TH}>p95</th>
          </>
        }
      >
        {table.shown.map((p) => {
          const f = shareOf(p.failed, p.calls)
          return (
            <tr key={`${p.host}${p.path}`} className={TR}>
              <td className={cn(TD, 'max-w-[420px] truncate')} title={`${p.host}${p.path}`}>
                <span className="font-mono text-xs">
                  <span className="text-muted-foreground">{p.host}</span>
                  {p.path}
                </span>
              </td>
              <td className={cn(TD, 'font-medium text-foreground')}>{num(p.calls)}</td>
              <td className={cn(TD, f >= 5 && 'font-medium text-error')}>{rate(f)}</td>
              <td className={TD}>{ms(p.p50Ms)}</td>
              <td className={TD}>{ms(p.p95Ms)}</td>
            </tr>
          )
        })}
      </TablePanel>
    </div>
  )
}
