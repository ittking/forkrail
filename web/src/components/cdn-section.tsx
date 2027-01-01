import { useTranslation } from 'react-i18next'
/*
 * A project's CDN section: one entry in the sidebar, four tabs. Overview
 * follows the window's requests to where each ended (a copy at the edge, the
 * firewall, a rule, a file, the server's cache or the app), says why the rest
 * weren't answered from a copy and how that affects response times. The
 * overview uses the server cache unless traffic from an external CDN is
 * recorded. The Cache tab shows each cache layer and provides purging.
 * Redirects and Routing rules are the project's own lists
 * (redirects-view.tsx, routing-rules-view.tsx); every step in order is the
 * routing order (routing-section.tsx), linked from Overview.
 */

import type { ReactNode } from 'react'
import { Link, useHydrated, useLocation, useNavigate } from '@tanstack/react-router'
import { keepPreviousData, useQuery } from '#/lib/react-query'
import { ArrowRight, ArrowUpRight, Info } from 'lucide-react'

import { q } from '#/lib/api'
import { type CdnOverview, type CdnTotals, type NotCached, type PathStep, change, share } from '#/lib/cdn'
import type { Range } from '#/lib/data/types'
import { compact, bytes, ms, num } from '#/lib/format'
import type { CacheStore } from '#/lib/next'
import { OBS_RANGES, isRange } from '#/lib/observability'
import { cn } from '#/lib/utils'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { BarList, Legend, Sparkline, StackedColumns } from './charts'
import { Meter, Panel, PanelHeader, sectionLink } from './common'
import { PurgeCard, Purges } from './cache-view'
import { useObsRange } from './observability-tabs'
import { ChartSkeleton, PanelSkeleton } from './skeletons'

const TABS = [
  { to: '/projects/$project/cdn', label: "nav.overview", exact: true },
  { to: '/projects/$project/cdn/caches', label: "nav.cache", exact: false },
  { to: '/projects/$project/cdn/redirects', label: "nav.redirects", exact: false },
  { to: '/projects/$project/cdn/rules', label: "routing.routingRules", exact: false },
] as const

const TAB = cn(
  'relative inline-flex h-9 shrink-0 items-center rounded-t-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
  'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-signal after:opacity-0 after:transition-opacity',
  'data-[status=active]:text-foreground data-[status=active]:after:opacity-100',
)

/** The section's tabs, as links that keep the window, and on Overview and Cache the window at the row's end. */
export function CdnTabs({ project }: { project: string }) {
  const { t } = useTranslation()
  const range = useObsRange()
  const search = range === '24h' ? {} : { range }
  const ranged = useLocation({ select: (l) => /\/cdn(\/caches)?\/?$/.test(l.pathname) })
  return (
    <div className="mb-4 flex items-center gap-3 border-b">
      <nav aria-label={t('nav.cacheRouting')} className="scroll-thin -ml-1 flex min-w-0 flex-1 gap-0.5 overflow-x-auto pl-1">
        {TABS.map((tab) => (
          <Link key={tab.to} to={tab.to} params={{ project }} search={search} activeOptions={{ exact: tab.exact, includeSearch: false }} className={TAB}>
            {t(tab.label)}
          </Link>
        ))}
      </nav>
      {ranged && <Window />}
    </div>
  )
}

/** The window the numbers cover. */
function Window() {
  const { t } = useTranslation()
  const range = useObsRange()
  const navigate = useNavigate()
  const choose = (v: string) => {
    if (!isRange(v)) return
    void navigate({ to: '.', search: ((s: Record<string, unknown>) => ({ ...s, range: v === '24h' ? undefined : v })) as never, replace: true })
  }
  return (
    <div className="shrink-0 pb-1">
      <Select value={range} onValueChange={choose}>
        <SelectTrigger size="sm" className="w-36" aria-label={t('routing.window')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {OBS_RANGES.map((r) => (
            <SelectItem key={r.value} value={r.value}>
              {t(`routing.window-${r.value}`, { defaultValue: r.label })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/* ── numbers and their change ────────────────────────────────── */

const pct1 = (n: number) => `${n.toFixed(1)}%`

/**
 * How a number moved since the window before, green when it moved the right
 * way. `points`: a rate's change in points, not in percent of itself.
 */
function Change({ now, before, good, points }: { now: number; before: number | null | undefined; good: 'up' | 'down'; points?: boolean }) {
  const { t } = useTranslation()
  const d = points ? (before == null ? null : now - before) : change(now, before)
  if (d == null || !Number.isFinite(d)) return null
  const flat = Math.abs(d) < 0.05
  const better = flat ? null : (d > 0) === (good === 'up')
  return (
    <span
      className={cn(
        'tnum inline-flex h-5 items-center rounded-md px-1.5 text-2xs font-medium',
        better === null ? 'bg-muted text-muted-foreground' : better ? 'bg-success-soft text-success' : 'bg-error-soft text-error',
      )}
      title={t('routing.changeAgainstPrevious')}
    >
      {flat ? '0%' : `${d > 0 ? '+' : ''}${Math.abs(d) >= 100 ? Math.round(d) : d.toFixed(1)}%`}
    </span>
  )
}

const errRate = (t: CdnTotals) => share(t.errors, t.requests)
const hitRate = (t: CdnTotals) => share(t.hits, t.hits + t.misses + t.bypasses)

/* ── Overview ────────────────────────────────────────────────── */

type CdnLink = '/projects/$project/cdn/caches' | '/projects/$project/cdn/redirects' | '/projects/$project/firewall' | '/projects/$project/observability'

/** Each place a request can end, in the order a request meets them. */
const STEPS: Record<PathStep, { label: string; color: string; to?: CdnLink }> = {
  edge: { label: 'routing.edgeCache', color: 'var(--series)', to: '/projects/$project/cdn/caches' },
  firewall: { label: "nav.firewall", color: 'var(--tint-rose)', to: '/projects/$project/firewall' },
  rules: { label: "routing.redirectsAndRules", color: 'var(--chart-3)', to: '/projects/$project/cdn/redirects' },
  files: { label: "routing.files", color: 'var(--tint-blue)' },
  server: { label: 'routing.serverCache', color: 'var(--tint-teal)', to: '/projects/$project/cdn/caches' },
  app: { label: 'routing.yourApp', color: 'var(--warning)', to: '/projects/$project/observability' },
  other: { label: "routing.other", color: 'var(--baseline)' },
}

const REASONS: Record<NotCached, string> = {
  miss: "routing.noCacheExpired",
  no_header: "routing.noCacheHeader",
  private: "routing.noCachePrivate",
  cookie: "routing.noCacheCookie",
  visitor: "routing.noCacheVisitor",
  method: "routing.noCacheMethod",
  error: "routing.noCacheError",
  page: "routing.noCachePage",
  tags: "routing.noCacheTags",
  off: "routing.noCacheOff",
  gone: "routing.noCacheGone",
  unrecorded: "routing.noCacheUnrecorded",
}

/**
 * The CDN's figures, from hydration on. The loader's query streams behind the page, so the browser
 * can have them before it hydrates what the server drew without them.
 */
function useCdn(project: string, range: Range) {
  const hydrated = useHydrated()
  const { data, isFetching } = useQuery({ ...q.cdnOverview(project, range), placeholderData: keepPreviousData })
  return { data: hydrated ? data : undefined, isFetching: hydrated && isFetching, hydrated }
}

export function CdnOverviewView({ project, range }: { project: string; range: Range }) {
  const { t } = useTranslation()
  const { data, isFetching } = useCdn(project, range)
  if (!data) return <OverviewSkeleton />
  const c = data.cdn
  if (!c) return <NotRecorded />
  const totals = c.totals
  const b = c.before
  // Without an edge, the cache's card only where something could have been kept: a site of
  // files alone has nothing for it.
  const cached = c.edge || c.series.some((p) => p.hits + p.misses + p.bypasses > 0)
  const corner = (to: '/projects/$project/observability' | '/projects/$project/cdn/caches' | '/projects/$project/firewall') => (
    <Link to={to} params={{ project }} search={to === '/projects/$project/firewall' ? {} : range === '24h' ? {} : { range }} className="text-muted-foreground hover:text-foreground" aria-label={t('routing.seeMore')}>
      <ArrowUpRight className="size-4" />
    </Link>
  )
  return (
    <div className={cn('flex flex-col gap-3 transition-opacity', isFetching && 'opacity-80')}>
      <RequestPath cdn={c} project={project} range={range} />
      <div className={cn('grid gap-3', cached ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
        <FigureCard title={t('routing.requests')} to={corner('/projects/$project/observability')}>
          <Figure label={t('routing.requests')} value={compact(totals.requests)} change={<Change now={totals.requests} before={b?.requests} good="up" />} trend={c.series.map((p) => p.requests)} />
          <Figure
            label={t('routing.errors5xx')}
            value={pct1(errRate(totals))}
            change={<Change now={errRate(totals)} before={b ? errRate(b) : null} good="down" points />}
            trend={c.series.map((p) => share(p.errors, p.requests))}
            color="var(--error)"
          />
          <Figure label={t('nav.firewall')} value={compact(totals.blocked)} change={<Change now={totals.blocked} before={b?.blocked} good="down" />} trend={c.series.map((p) => p.blocked)} color="var(--tint-rose)" />
        </FigureCard>
        {cached && (
          <FigureCard title={c.edge ? t('routing.edgeCache') : t('routing.serverCache')} to={corner('/projects/$project/cdn/caches')}>
            <Figure label={t('routing.hitRate')} value={pct1(hitRate(totals))} change={<Change now={hitRate(totals)} before={b ? hitRate(b) : null} good="up" points />} trend={c.series.map((p) => share(p.hits, p.hits + p.misses + p.bypasses))} />
            {c.split ? (
              <>
                <Figure label={t('routing.misses')} value={compact(totals.misses)} change={<Change now={totals.misses} before={c.beforeSplit ? b?.misses : null} good="down" />} trend={c.series.map((p) => p.misses)} color="var(--warning)" />
                <Figure label={t('routing.bypasses')} value={compact(totals.bypasses)} change={<Change now={totals.bypasses} before={c.beforeSplit ? b?.bypasses : null} good="down" />} trend={c.series.map((p) => p.bypasses)} color="var(--baseline)" />
              </>
            ) : (
              // Where misses and bypasses aren't told apart, the hits and the rest.
              <>
                <Figure label={t('routing.hits')} value={compact(totals.hits)} change={<Change now={totals.hits} before={b?.hits} good="up" />} trend={c.series.map((p) => p.hits)} />
                <Figure
                  label={t('routing.notCached')}
                  value={compact(totals.misses + totals.bypasses)}
                  change={<Change now={totals.misses + totals.bypasses} before={b ? b.misses + b.bypasses : null} good="down" />}
                  trend={c.series.map((p) => p.misses + p.bypasses)}
                  color="var(--warning)"
                />
              </>
            )}
          </FigureCard>
        )}
        <FigureCard title={t('routing.timeFirstByte')}>
          <Figure label={t('routing.all')} value={totals.ttfbP90 == null ? '—' : ms(totals.ttfbP90)} change={totals.ttfbP90 != null && <Change now={totals.ttfbP90} before={b?.ttfbP90} good="down" />} trend={c.series.map((p) => p.ttfbP90 ?? 0)} />
          <Figure label={t('routing.cached')} value={totals.ttfbCachedP90 == null ? '—' : ms(totals.ttfbCachedP90)} change={totals.ttfbCachedP90 != null && <Change now={totals.ttfbCachedP90} before={b?.ttfbCachedP90} good="down" />} trend={c.series.map((p) => p.ttfbCachedP90 ?? 0)} color="var(--tint-teal)" />
          <Figure label={t('routing.notCached')} value={totals.ttfbFreshP90 == null ? '—' : ms(totals.ttfbFreshP90)} change={totals.ttfbFreshP90 != null && <Change now={totals.ttfbFreshP90} before={b?.ttfbFreshP90} good="down" />} trend={c.series.map((p) => p.ttfbFreshP90 ?? 0)} color="var(--warning)" />
        </FigureCard>
      </div>
      <NotCachedPanel cdn={c} />
    </div>
  )
}

/** One figure of a card: its name, value and change on the left, its trend on the right. */
function Figure({ label, value, change: moved, trend, color }: { label: string; value: ReactNode; change?: ReactNode; trend?: number[]; color?: string }) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-[minmax(0,7rem)_1fr] items-center gap-3 px-4 py-2">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <span className="tnum text-base leading-none font-medium text-foreground">{value}</span>
          {moved}
        </p>
      </div>
      {trend ? <Sparkline values={trend} color={color} className="h-7" label={t('routing.chartOverWindow', { label })} /> : <span />}
    </div>
  )
}

/** A card of figures, its title linking to where they're shown in full. */
function FigureCard({ title, to, children }: { title: string; to?: ReactNode; children: ReactNode }) {
  return (
    <Panel className="min-w-0">
      <div className="flex items-center justify-between border-b px-4 py-2">
        <h2 className="title">{title}</h2>
        {to}
      </div>
      <div className="divide-y">{children}</div>
    </Panel>
  )
}

/** The window's requests by where each ended, and the share that never needed the app. */
function RequestPath({ cdn, project, range }: { cdn: CdnOverview; project: string; range: Range }) {
  const { t } = useTranslation()
  const totals = cdn.totals
  const b = cdn.before
  const all = cdn.path.reduce((a, p) => a + p.requests, 0)
  const app = cdn.path.find((p) => p.step === 'app')
  const allBefore = cdn.path.reduce((a, p) => a + (p.before ?? 0), 0)
  const without = share(all - (app?.requests ?? 0), all)
  const withoutBefore = allBefore ? share(allBefore - (app?.before ?? 0), allBefore) : null
  const search = range === '24h' ? {} : { range }
  return (
    <Panel className="min-w-0">
      <div className="flex flex-col gap-2.5 px-4 py-3">
        {/* The title, the figure the panel exists for, and the way to every step, on one line. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="title mr-2">{t('routing.requestEnd')}</h2>
          {/* A static site answered at the edge says so; without an edge, what never needed an app. */}
          {app || !cdn.edge ? (
            <>
              <span className="display tnum text-xl leading-none">{pct1(without)}</span>
              <span className="text-sm text-muted-foreground">{t('routing.noAppNeeded')}</span>
              <Change now={without} before={withoutBefore} good="up" points />
            </>
          ) : (
            <>
              <span className="display tnum text-xl leading-none">{pct1(hitRate(totals))}</span>
              <span className="text-sm text-muted-foreground">{t('routing.cacheAnswered')}</span>
              <Change now={hitRate(totals)} before={b ? hitRate(b) : null} good="up" points />
            </>
          )}
          <Link to="/projects/$project/cdn/routing-order" params={{ project }} className={cn(sectionLink, 'ml-auto inline-flex items-center gap-1')}>
            {t('routing.routingOrder')} <ArrowRight className="size-3" />
          </Link>
        </div>
        <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full" role="img" aria-label={t('routing.requestEndGraphic')}>
          {cdn.path.map((p) => (
            <span key={p.step} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${share(p.requests, all)}%`, minWidth: 3, background: STEPS[p.step].color }} title={`${t(STEPS[p.step].label)}: ${pct1(share(p.requests, all))}`} />
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
          {cdn.path.map((p) => {
            const s = STEPS[p.step]
            const body = (
              <>
                <span className="size-2 shrink-0 rounded-[2px]" style={{ background: s.color }} />
                <span className="text-foreground">{t(s.label)}</span>
                <span className="tnum font-medium text-foreground">{pct1(share(p.requests, all))}</span>
                <span className="tnum text-muted-foreground">{compact(p.requests)}</span>
              </>
            )
            return (
              <li key={p.step}>
                {s.to ? (
                  <Link to={s.to} params={{ project }} search={s.to.startsWith('/projects/$project/cdn') ? search : {}} className="inline-flex items-center gap-1.5 text-sm underline-offset-4 hover:underline">
                    {body}
                  </Link>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-sm">{body}</span>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </Panel>
  )
}

/** What the edge didn't answer from a copy: why, and the paths it happened to most. */
function NotCachedPanel({ cdn }: { cdn: CdnOverview }) {
  const { t } = useTranslation()
  const reasons = cdn.notCached
  const paths = cdn.notCachedPaths ?? []
  const all = (reasons ?? []).reduce((a, r) => a + r.requests, 0)
  // Not recorded on this install yet: nothing to show.
  if (!reasons) return null
  return (
    <Panel className="min-w-0">
      <PanelHeader title={t('routing.notCached')} className="px-4 py-2" />
      {!reasons.length ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">{t('routing.fullyCached')}</p>
      ) : (
        <div className="grid gap-x-6 gap-y-3 px-1 py-2 lg:grid-cols-2">
          <div className="min-w-0">
            <p className="mb-1.5 px-3 text-xs text-muted-foreground">{t('routing.why')}</p>
            <BarList dense items={reasons.map((r) => ({ key: r.reason, label: t(REASONS[r.reason]), value: r.requests, extra: pct1(share(r.requests, all)) }))} />
          </div>
          {paths.length > 0 && (
            <div className="min-w-0">
              <p className="mb-1.5 px-3 text-xs text-muted-foreground">{t('routing.paths')}</p>
              <BarList dense items={paths.map((p) => ({ key: p.path, label: <span className="font-mono text-xs">{p.path}</span>, value: p.requests, extra: t(REASONS[p.reason]), title: p.path }))} />
            </div>
          )}
        </div>
      )}
    </Panel>
  )
}

function NotRecorded() {
  const { t } = useTranslation()
  return (
    <Panel>
      <p className="flex items-start gap-2.5 px-4 py-4 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" />
        {t('routing.cdnNoRequests')}
      </p>
    </Panel>
  )
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <PanelSkeleton rows={2} />
      <div className="grid gap-3 lg:grid-cols-3">
        <PanelSkeleton rows={3} />
        <PanelSkeleton rows={3} />
        <PanelSkeleton rows={3} />
      </div>
    </div>
  )
}

/* ── Cache ───────────────────────────────────────────────────── */

const EDGE_SERIES = [
  { key: 'hits', label: "routing.hit", color: 'var(--series)' },
  { key: 'misses', label: "routing.miss", color: 'var(--warning)' },
  { key: 'bypasses', label: "routing.bypass", color: 'var(--baseline)' },
]
/** Where misses and bypasses aren't told apart. */
const EDGE_TWO = [
  { key: 'hits', label: "routing.hit", color: 'var(--series)' },
  { key: 'rest', label: 'routing.notCached', color: 'var(--warning)' },
]
const SERVER_SERIES = [
  { key: 'hits', label: "routing.served", color: 'var(--tint-teal)' },
  { key: 'revalidations', label: "routing.revalidated", color: 'var(--series)' },
  { key: 'misses', label: "routing.miss", color: 'var(--warning)' },
]

function ChartTile({ title, figure, sub, children, legend, className }: { title: string; figure?: ReactNode; sub?: ReactNode; children: ReactNode; legend?: ReactNode; className?: string }) {
  return (
    <Panel className={cn('min-w-0', className)}>
      <PanelHeader title={title} className="px-4 py-2" />
      <div className="px-4 pt-3">
        {figure && <div className="flex flex-wrap items-center gap-1.5">{figure}</div>}
        {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
      </div>
      <div className="px-2 pt-2 pb-2">{children}</div>
      {legend && <div className="px-4 pb-3">{legend}</div>}
    </Panel>
  )
}

export function CdnCachesView({ project, range }: { project: string; range: Range }) {
  const { t } = useTranslation()
  const { data, isFetching, hydrated } = useCdn(project, range)
  const { data: proj } = useQuery(q.project(project))
  // From hydration on, like the figures (`useCdn`).
  const production = hydrated ? proj?.deployments.find((d) => d.current) : undefined
  const next = production?.framework === 'Next.js'
  const dataCache = useQuery({ ...q.cacheStore(project, production?.id ?? '', 'production'), enabled: next }).data?.store
  const edgeSeries = (data?.cdn?.split ? EDGE_SERIES : EDGE_TWO).map((series) => ({ ...series, label: t(series.label) }))
  const serverSeries = SERVER_SERIES.map((series) => ({ ...series, label: t(series.label) }))
  const c = data?.cdn
  const isr = c?.isr && c.isr.totals.hits + c.isr.totals.misses > 0 ? c.isr : null
  // Without an edge, a Next.js project's server cache is the pages one (ISR) beside its data cache;
  // another project's is the answers the routers kept.
  const edgeTile = !!c && (c.edge || !next)
  // A Next.js project's tiles share the row: the edge, the server cache, and the data cache where it's listed.
  const tiles = !c || !next ? 3 : 1 + (edgeTile ? 1 : 0) + (dataCache ? 1 : 0)
  // The latest purges sit beside the form once there are any; until then the form is alone.
  const purges = useQuery(q.cachePurges(project))
  const history = !hydrated || purges.isPending || (purges.data?.purges.length ?? 0) > 0
  return (
    <div className={cn('flex flex-col gap-3 transition-opacity', isFetching && 'opacity-80')}>
      <div className={cn('grid gap-3', tiles === 3 && 'lg:grid-cols-3', tiles === 2 && 'lg:grid-cols-2')}>
        {!data ? (
          <>
            <ChartSkeleton height={200} />
            <ChartSkeleton height={200} />
            <ChartSkeleton height={200} />
          </>
        ) : !c ? (
          <div className="lg:col-span-3">
            <NotRecorded />
          </div>
        ) : (
          <>
            {edgeTile && !c.edge && !c.series.some((p) => p.hits + p.bypasses > 0) ? (
              <div className="lg:col-span-3">
                <EmptyTile title={t('routing.serverCache')} text={t('routing.noCacheTraffic')} />
              </div>
            ) : edgeTile && (
              <ChartTile
                className={next ? undefined : 'lg:col-span-3'}
                title={c.edge ? t('routing.edgeCache') : t('routing.serverCache')}
                figure={
                  <>
                    <span className="display text-xl leading-none">{pct1(hitRate(c.totals))}</span>
                    <Change now={hitRate(c.totals)} before={c.before ? hitRate(c.before) : null} good="up" points />
                  </>
                }
                sub={c.edge ? t('routing.hitRateNearby') : t('routing.serverAnswersKept')}
                legend={<Legend series={edgeSeries} />}
              >
                <StackedColumns
                  points={c.series.map((p) => ({ t: p.t, values: c.split ? [p.hits, p.misses, p.bypasses] : [p.hits, p.misses + p.bypasses] }))}
                  series={edgeSeries}
                  bucketMs={c.bucketMs}
                  height={next ? 130 : 150}
                />
              </ChartTile>
            )}
            {/* The server cache and the data cache are Next.js's: another project shows the edge alone. */}
            {!next ? null : isr ? (
              <ChartTile
                title={t('routing.serverCache')}
                figure={
                  <>
                    <span className="display text-xl leading-none">{pct1(share(isr.totals.hits, isr.totals.hits + isr.totals.misses))}</span>
                    <Change now={share(isr.totals.hits, isr.totals.hits + isr.totals.misses)} before={isr.before ? share(isr.before.hits, isr.before.hits + isr.before.misses) : null} good="up" points />
                  </>
                }
                sub={t('routing.isrPageHits')}
                legend={<Legend series={serverSeries} />}
              >
                <StackedColumns points={isr.series.map((p) => ({ t: p.t, values: [p.hits, p.revalidations, p.misses] }))} series={serverSeries} bucketMs={isr.series.length > 1 ? isr.series[1].t - isr.series[0].t : c.bucketMs} height={130} />
              </ChartTile>
            ) : (
              <EmptyTile title={t('routing.serverCache')} text={t('routing.noIsrPageHits')} />
            )}
            {next && dataCache && <DataCache store={dataCache} />}
          </>
        )}
      </div>
      <div className={cn('grid items-start gap-3', history && 'lg:grid-cols-2')}>
        <PurgeCard project={project} pick={null} next={next} brief />
        {history && (hydrated ? <Purges project={project} brief /> : <ChartSkeleton height={120} />)}
      </div>
    </div>
  )
}

function EmptyTile({ title, text }: { title: string; text: string }) {
  return (
    <Panel className="min-w-0">
      <PanelHeader title={title} className="px-4 py-2" />
      <p className="px-4 py-4 text-sm text-muted-foreground">{text}</p>
    </Panel>
  )
}

/** Next.js's data cache for production: how full it is, and how many entries the servers keep. */
function DataCache({ store: s }: { store: CacheStore }) {
  const { t } = useTranslation()
  return (
    <Panel className="flex min-w-0 flex-col">
      <PanelHeader title={t('routing.dataCache')} className="px-4 py-2" />
      <div className="flex flex-1 flex-col divide-y">
        <div className="flex flex-1 flex-col justify-center px-4 py-3">
          <p className="display text-xl leading-none">{bytes(s.totals.data.bytes)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('routing.fetchCacheSize', { size: bytes(s.dataLimitBytes) })}</p>
          <Meter value={s.totals.data.bytes} max={s.dataLimitBytes} className="mt-2" />
        </div>
        <div className="flex flex-1 flex-col justify-center px-4 py-3">
          <p className="text-xs text-muted-foreground">{t('routing.dataEntries')}</p>
          <p className="display tnum mt-1 text-xl leading-none">{num(s.totals.data.entries)}</p>
        </div>
        <div className="flex flex-1 flex-col justify-center px-4 py-3">
          <p className="text-xs text-muted-foreground">{t('routing.useCacheEntries')}</p>
          <p className="display tnum mt-1 text-xl leading-none">{num(s.totals['use-cache'].entries)}</p>
        </div>
      </div>
    </Panel>
  )
}

