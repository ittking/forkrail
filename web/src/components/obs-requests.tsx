import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { keepPreviousData, useQuery, useSuspenseQuery } from '#/lib/react-query'

import { q } from '#/lib/api'
import type { Range } from '#/lib/data/types'
import { bytes, compactFor, num, pct, rate } from '#/lib/format'
import { SERVED, SERVED_WORDS } from '#/lib/observability'
import { cn } from '#/lib/utils'
import { onServer, say } from '#/lib/place'
import { BarList, Legend, Lines, StackedColumns } from './charts'
import { Panel, PanelHeader } from './common'
import { ChartCard, ObsEmpty, ObsSkeleton, StatStrip, TD, TH, TR, TablePanel, shareOf, useFirstRows } from './observability-tabs'

const makeTransferSeries = (t: TFunction) => [
  { key: 'out', label: t('observe.sent'), color: 'var(--series)' },
  { key: 'in', label: t('observe.received'), color: 'var(--tint-teal)' },
]

/**
 * Every public request: what answered it (a function, the cache, the
 * deployment's files, a redirect, the firewall...), the data each way, the
 * busiest paths (a project's) and the hosts they came to.
 */
export function RequestsTab({ project, range }: { project?: string; range: Range }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const transferSeries = makeTransferSeries(t)
  // The first window's numbers come with the page (drawn on the server as they hydrate); a later window's load with the last ones shown.
  const [first] = useState(range)
  useSuspenseQuery(q.requestStats(project, first))
  const { data, isFetching } = useQuery({ ...q.requestStats(project, range), placeholderData: keepPreviousData })
  const table = useFirstRows(data?.stats.paths ?? [])
  if (!data) return <ObsSkeleton />
  const r = data.stats
  const totals = r.totals
  if (!totals.requests) return <ObsEmpty>{t(project ? 'observe.noProjectRequests' : 'observe.noTeamRequests')}</ObsEmpty>
  const shown = SERVED.filter((k) => totals.served[k] > 0)
  const servedLabel = (key: (typeof SERVED)[number]) => t(onServer && key === 'function' ? 'observe.app' : `observe.served_${key}`)
  const servedAbout = (key: (typeof SERVED)[number]) => t(onServer && (key === 'function' || key === 'cache') ? `observe.servedHintServer_${key}` : `observe.servedHint_${key}`)
  const series = shown.map((k) => ({ key: k, label: servedLabel(k), color: SERVED_WORDS[k].color }))
  const perSecond = totals.requests / ((r.series.length * r.bucketMs) / 1000)
  const without = totals.requests - totals.served.function
  return (
    <div className={cn('flex flex-col gap-4 transition-opacity', isFetching && 'opacity-80')}>
      <StatStrip
        items={[
          { label: t('observe.requests'), value: compact(totals.requests), sub: t('observe.perSecond', { rate: perSecond.toFixed(2) }) },
          { label: say(t('observe.noFunctionRun'), t('observe.withoutApp')), value: pct(shareOf(without, totals.requests), 1), sub: t('observe.noFunctionHint'), title: say(t('observe.routersAnswered'), t('observe.routerAnswered')) },
          { label: t('observe.dataSent'), value: bytes(totals.bytesOut), sub: t('observe.responseBodies') },
          { label: t('observe.dataReceived'), value: bytes(totals.bytesIn), sub: t('observe.requestBodies') },
          { label: t('observe.notFound'), value: rate(shareOf(totals.served.not_found, totals.requests)), sub: t('observe.requestCount', { count: totals.served.not_found, shown: num(totals.served.not_found) }), color: SERVED_WORDS.not_found.color },
          { label: t('nav.firewall'), value: num(totals.served.firewall), sub: t('observe.firewallBlockedHint'), color: SERVED_WORDS.firewall.color },
        ]}
      />
      <ChartCard title={t('observe.whatAnswered')} description={t('observe.requestsBySource')} legend={<Legend series={series} />}>
        <StackedColumns format={compact} unit={t('observe.requestUnit')} points={r.series.map((p) => ({ t: p.t, values: shown.map((k) => p.served[k]) }))} series={series} bucketMs={r.bucketMs} height={220} />
      </ChartCard>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title={t('observe.dataTransfer')} description={say(t('observe.routerBodies'), t('observe.bodyTransfer'))} legend={<Legend series={transferSeries} />}>
          <Lines points={r.series.map((p) => ({ t: p.t, values: [p.bytesOut, p.bytesIn] }))} series={transferSeries} format={bytes} bucketMs={r.bucketMs} label={t('observe.dataSentAndReceived')} height={330} />
        </ChartCard>
        <Panel>
          <PanelHeader title={t('observe.bySource')} description={t('observe.overWindow')} />
          <div className="p-2">
            <BarList format={compact}
              items={shown
                .map((k) => ({ key: k, label: servedLabel(k), value: totals.served[k], extra: pct(shareOf(totals.served[k], totals.requests), 1), title: servedAbout(k) }))
                .sort((a, b) => b.value - a.value)}
            />
          </div>
        </Panel>
      </div>
      <div className={cn('grid items-start gap-4', project && 'xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]')}>
        {project && (
          <TablePanel
            title={t('observe.busiestPaths')}
            description={t('observe.commonSource')}
            head={
              <>
                <th className={TH}>{t('observe.path')}</th>
                <th className={TH}>{t('observe.requests')}</th>
                <th className={TH}>{t('observe.answeredBy')}</th>
                <th className={TH}>5xx</th>
                <th className={TH}>{t('observe.sent')}</th>
              </>
            }
            minWidth={600}
            footer={table.footer}
          >
            {table.shown.map((p) => (
              <tr key={p.path} className={TR}>
                <td className={cn(TD, 'max-w-[320px] truncate')} title={p.path}>
                  <span className="font-mono text-xs">{p.path}</span>
                </td>
                <td className={cn(TD, 'font-medium text-foreground')}>{num(p.requests)}</td>
                <td className={TD}>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-[2px]" style={{ background: SERVED_WORDS[p.served].color }} />
                    {servedLabel(p.served)}
                  </span>
                </td>
                <td className={cn(TD, shareOf(p.errors, p.requests) >= 1 && 'font-medium text-error')}>{rate(shareOf(p.errors, p.requests))}</td>
                <td className={TD}>{bytes(p.bytesOut)}</td>
              </tr>
            ))}
          </TablePanel>
        )}
        <Panel>
          <PanelHeader title={t('observe.domains')} description={t('observe.requestHosts')} />
          <div className="p-2">
            <BarList format={compact} items={r.hosts.map((h) => ({ key: h.host, label: <span className="font-mono text-xs">{h.host}</span>, value: h.requests, extra: bytes(h.bytesOut) }))} />
          </div>
        </Panel>
      </div>
    </div>
  )
}
