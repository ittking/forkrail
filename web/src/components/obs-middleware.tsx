import { useTranslation } from 'react-i18next'
import { Info } from 'lucide-react'
import { useState } from 'react'
import { keepPreviousData, useQuery, useSuspenseQuery } from '#/lib/react-query'

import { q } from '#/lib/api'
import type { Range } from '#/lib/data/types'
import { compactFor, ms, msFrom0, num, pct, rate } from '#/lib/format'
import { MW_RESULTS, MW_WORDS } from '#/lib/observability'
import { cn } from '#/lib/utils'
import { Legend, Lines, StackedColumns } from './charts'
import { Panel } from './common'
import { ChartCard, ObsEmpty, ObsSkeleton, ProjectCell, StatStrip, TD, TH, TR, TablePanel, shareOf, useFirstRows } from './observability-tabs'

const LATENCY_SERIES = [
  { key: 'p50', label: 'p50', color: 'var(--muted-foreground)', dashed: true },
  { key: 'p95', label: 'p95', color: 'var(--series)' },
]

/**
 * What a Next.js app's middleware did with the requests it matched, as the
 * routers ran it: let through, rewritten, redirected, answered itself or
 * failed, how long it took, and by path.
 */
export function MiddlewareTab({ project, range }: { project?: string; range: Range }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  // The first window's numbers come with the page (drawn on the server as they hydrate); a later window's load with the last ones shown.
  const [first] = useState(range)
  useSuspenseQuery(q.middlewareStats(project, first))
  const { data, isFetching } = useQuery({ ...q.middlewareStats(project, range), placeholderData: keepPreviousData })
  const table = useFirstRows(data?.stats.paths ?? [])
  if (!data) return <ObsSkeleton />
  const m = data.stats
  if (!m.recorded) {
    return (
      <Panel className="flex items-start gap-2.5 px-5 py-6 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" />
        {t('observe.middlewareNotRecorded')}
      </Panel>
    )
  }
  const totals = m.totals
  if (!totals.requests) return <ObsEmpty>{t('observe.noMiddleware')}</ObsEmpty>
  const shown = MW_RESULTS.filter((k) => totals.results[k] > 0)
  const series = shown.map((k) => ({ key: k, label: t(`observe.middlewareResult_${k}`), color: MW_WORDS[k].color }))
  const share = (n: number) => pct(shareOf(n, totals.requests), 1)
  return (
    <div className={cn('flex flex-col gap-4 transition-opacity', isFetching && 'opacity-80')}>
      <StatStrip
        items={[
          { label: t('observe.requests'), value: compact(totals.requests), sub: t('observe.middlewareRanFor') },
          { label: t('observe.middlewareResult_next'), value: share(totals.results.next), sub: t('observe.middlewareContinuedHint'), color: MW_WORDS.next.color },
          { label: t('observe.rewrites'), value: share(totals.results.rewrite + totals.results.external), sub: t('observe.requestCount', { count: totals.results.rewrite + totals.results.external, shown: num(totals.results.rewrite + totals.results.external) }), color: MW_WORDS.rewrite.color },
          { label: t('observe.redirects'), value: share(totals.results.redirect), sub: t('observe.requestCount', { count: totals.results.redirect, shown: num(totals.results.redirect) }), color: MW_WORDS.redirect.color },
          { label: t('observe.failed'), value: rate(shareOf(totals.results.failed, totals.requests)), sub: t('observe.requestCount', { count: totals.results.failed, shown: num(totals.results.failed) }), tone: shareOf(totals.results.failed, totals.requests) >= 1 ? 'error' : undefined },
          { label: t('observe.middlewareTime'), value: ms(totals.p50Ms), sub: `p50 · p95 ${ms(totals.p95Ms)}` },
        ]}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title={t('observe.middlewareOutcomes')} legend={<Legend series={series} />}>
          <StackedColumns format={compact} unit={t('observe.requestUnit')} points={m.series.map((p) => ({ t: p.t, values: shown.map((k) => p.results[k]) }))} series={series} bucketMs={m.bucketMs} height={200} />
        </ChartCard>
        <ChartCard title={t('observe.middlewareTime')} description={t('observe.beforePageOrRoute')} legend={<Legend series={LATENCY_SERIES} />}>
          <Lines points={m.series.map((p) => ({ t: p.t, values: [p.p50, p.p95] }))} series={LATENCY_SERIES} bucketMs={m.bucketMs} format={msFrom0} label={t('observe.middlewarePercentiles')} height={200} />
        </ChartCard>
      </div>
      <TablePanel
        title={project ? t('observe.paths') : t('nav.projects')}
        description={project ? t('observe.middlewareBusiest') : t('observe.busiestFirst')}
        head={
          <>
            <th className={TH}>{project ? t('observe.path') : t('projects.project')}</th>
            <th className={TH}>{t('observe.requests')}</th>
            <th className={TH}>{t('observe.mostly')}</th>
            <th className={TH}>{t('observe.failed')}</th>
            <th className={TH}>p95</th>
          </>
        }
        minWidth={560}
        footer={table.footer}
      >
        {table.shown.map((p) => (
          <tr key={p.path} className={TR}>
            <td className={cn(TD, 'max-w-[360px] truncate')} title={p.path}>
              {project ? <span className="font-mono text-xs">{p.path}</span> : <ProjectCell name={p.path} tab="middleware" />}
            </td>
            <td className={cn(TD, 'font-medium text-foreground')}>{num(p.requests)}</td>
            <td className={TD}>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-[2px]" style={{ background: MW_WORDS[p.result].color }} />
                {t(`observe.middlewareResult_${p.result}`)}
              </span>
            </td>
            <td className={cn(TD, p.failed > 0 && 'font-medium text-error')}>{p.failed ? num(p.failed) : '—'}</td>
            <td className={TD}>{ms(p.p95Ms)}</td>
          </tr>
        ))}
      </TablePanel>
    </div>
  )
}
