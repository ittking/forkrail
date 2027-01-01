import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useHydrated, Link } from '@tanstack/react-router'
import { keepPreviousData, useQuery } from '#/lib/react-query'
import { ArrowDownLeft, ArrowRightLeft, Boxes, Braces, CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, CircleDot, Copy, Database, Globe, Image as ImageIcon, Layers, MapPin, Maximize2, Minimize2, GitBranch, Link2, Pin, RefreshCw, Route as RouteIcon, Search, Server, Shapes, SquareFunction, SquareTerminal, Waypoints, X, Zap, type LucideIcon } from 'lucide-react'

import { LOG_RANGES, fetchLines, fetchLogs, packKnown, q, tailLogs, type LogRange, type LogWindow } from '#/lib/api'
import { servedBy, type LogFacet, type LogFilters } from '#/lib/data/fixtures'
import { RAN_CODE, type Deployment, type LineFacet, type LineFilters, type LogLine, type LogView } from '#/lib/data/types'
import { onServer, say } from '#/lib/place'

/** What answered a request, in words (the `served` facet). */
const makeServedLabels = (t: TFunction): Record<string, string> => ({
  function: say(t('observe.function'), t('observe.app')),
  static: t('observe.staticFile'),
  cache: t('observe.responseCache'),
  image: t('observe.imageOptimization'),
  middleware: t('observe.routingMiddleware'),
  redirect: t('observe.redirect'),
  external: t('observe.externalRewrite'),
  overflow: t('observe.appOtherAddress'),
  blocked: t('nav.firewall'),
  analytics: t('observe.webAnalytics'),
  paused: t('observe.pausedProject'),
  router: t('observe.routerResponse'),
})
/** What answered, short, for All traffic's column; and its mark's colour. */
const makeServedShortLabels = (t: TFunction): Record<string, string> => ({ router: t('observe.router'), analytics: t('nav.analytics'), paused: t('observe.paused'), image: t('observe.image'), middleware: t('observe.middleware'), cache: t('nav.cache'), overflow: t('observe.otherAddress') })
const SERVED_MARK: Record<string, string> = {
  function: 'text-signal-mark',
  middleware: 'text-signal-mark',
  cache: 'text-success',
  static: 'text-neutral',
  image: 'text-neutral',
  analytics: 'text-neutral',
  redirect: 'text-tint-blue',
  external: 'text-tint-blue',
  overflow: 'text-signal-mark',
  blocked: 'text-error',
  paused: 'text-warning',
  router: 'text-warning',
}
const isRan = (served: string) => (RAN_CODE as readonly string[]).includes(served)

/** What kind of request it was (the `type` facet: `RequestType`). */
const makeTypeLabels = (t: TFunction): Record<string, string> => ({ page: t('observe.page'), api: t('observe.apiEndpoint'), server_fn: t('observe.serverFunction'), rsc: t('observe.serverComponents'), cron: t('observe.scheduleRun') })

/** A request's printed output at its worst (the `output` facet). */
const makeOutputLabels = (t: TFunction): Record<string, string> => ({ error: t('observe.hasErrors'), warning: t('observe.hasWarnings'), info: t('observe.infoOnly') })
const OUTPUT_MARK: Record<string, string> = { error: 'text-error', warning: 'text-warning', info: 'text-neutral' }
const makeLevelLabels = (t: TFunction): Record<string, string> => ({ info: t('observe.info'), warning: t('observe.warning'), error: t('status.error') })

/** The views, as the dropdown names them. */
const makeViews = (t: TFunction): { key: LogView; label: string; icon: LucideIcon; help: string }[] => [
  { key: 'requests', label: t('observe.requests'), icon: SquareFunction, help: t('observe.ranCodeHint') },
  { key: 'all', label: t('observe.allTraffic'), icon: Globe, help: t('observe.allTrafficHint') },
  { key: 'runtime', label: t('observe.runtimeLogs'), icon: SquareTerminal, help: t('observe.runtimeLogsHint') },
]
const makeLineSeries = (t: TFunction): Series[] => [
  { key: 'ok', label: t('observe.info'), color: 'var(--series)' },
  { key: 'client', label: t('observe.warning'), color: 'var(--warning)' },
  { key: 'server', label: t('status.error'), color: 'var(--error)' },
]

/** What the routers' response cache did, in words (its cache-status header's value). */
const makeCacheLabels = (t: TFunction): Record<string, string> => ({
  HIT: t('observe.hit'),
  STALE: t('observe.staleRegenerating'),
  PRERENDER: t('observe.prerendered'),
  MISS: t('observe.miss'),
  REVALIDATED: t('observe.revalidated'),
  BYPASS: t('observe.bypassed'),
  background: t('observe.cacheRegenerated'),
  peer: t('observe.cachePeer'),
})
const makeCacheHelp = (t: TFunction): Record<string, string> => ({
  HIT: say(t('observe.cacheHitCloud'), t('observe.cacheHitServer')),
  STALE: t('observe.cacheStaleHint'),
  PRERENDER: say(t('observe.cachePrerenderCloud'), t('observe.cachePrerenderServer')),
  MISS: t(onServer ? 'observe.cacheMissServer' : 'observe.cacheMissCloud'),
  REVALIDATED: t('observe.cacheRevalidatedHint'),
  BYPASS: t(onServer ? 'observe.cacheBypassServer' : 'observe.cacheBypassCloud'),
  background: t('observe.cacheBackgroundHint'),
  peer: t('observe.cachePeerHint'),
})
/** A cache status as a tag: what was served from the cache stands out. */
const cacheTone = (v: string) => (v === 'HIT' || v === 'PRERENDER' ? 'success' : v === 'STALE' ? 'warning' : v === 'REVALIDATED' ? 'signal' : 'plain') as 'success' | 'warning' | 'signal' | 'plain'
const cacheShort = (v: string) => ({ background: 'BACKGROUND', peer: 'PEER' })[v] ?? v

/** What Routing Middleware said. */
const makeMiddlewareLabels = (t: TFunction): Record<string, string> => ({
  next: t('observe.passedThrough'),
  rewrite: t('observe.rewrote'),
  external: t('observe.rewroteElsewhere'),
  redirect: t('observe.redirected'),
  answer: t('observe.answered'),
  failed: t('observe.failed'),
  timeout: t('observe.timedOut'),
  unavailable: t('observe.unavailable'),
  too_large: t('observe.bodyTooLarge'),
})
const middlewareFailed = (v: string) => ['failed', 'timeout', 'unavailable', 'too_large'].includes(v)

/** What skew protection made of a request that named a deployment. */
const makeSkewLabels = (t: TFunction): Record<string, string> => ({
  pinned: t('observe.pinnedDeployment'),
  current: t('observe.namedCurrentDeployment'),
  document: t('observe.notPinnedDocument'),
  cross_site: t('observe.notPinnedCrossSite'),
  environment: t('observe.notPinnedEnvironment'),
  threshold: t('observe.notPinnedThreshold'),
  expired: t('observe.notPinnedExpired'),
  unknown: t('observe.unknownDeployment'),
})

/** An image request's source, width and quality, from its query. */
function imageOf(r: LogRow, t: TFunction) {
  if (!r.outcome.startsWith('image_')) return null
  const p = new URLSearchParams(r.query.replace(/^\?/, ''))
  const url = p.get('url') ?? ''
  return { url, name: url.split('/').pop() || url || t('observe.runtimeImageFallback'), width: p.get('w'), quality: p.get('q') }
}
const makeImageResults = (t: TFunction): Record<string, string> => ({
  image_hit: t('observe.imageHit'),
  image_miss: t('observe.imageResized'),
  image_stale: t('observe.imageStale'),
  image_refused: t('observe.refused'),
  image_failed: t('observe.failed'),
})
import type { LogRow, LogUpdate } from '#/lib/data/types'
import { bytes, clockMs, compactFor, day, flag, hourMin, ms, num, rate } from '#/lib/format'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '#/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '#/components/ui/sheet'
import { Legend, Timeline, type Series } from './charts'
import { Logo, Tag, runtimeLabel } from './common'
import { LogText } from './log-text'
import { countryLabel } from './observability-tabs'
import { BuiltWith, frameworkLabel } from './logos'
import { ProjectLogo } from './project-logo'
import { ProjectName, useProjectTitles } from './project-name'
import { Dot, HttpStatus, statusTone } from './status'
import { Bone, ChartSkeleton } from './skeletons'

const MAX_ROWS = 600
/** How often the live tail asks for more. */
const TAIL_MS = 2_000
/**
 * How far back each poll looks again. Each router ships its log in 2 s batches,
 * requests, lines and calls apart, so a request can land after a later one from
 * the other router, and seconds ahead of its own lines.
 */
const TAIL_WINDOW_MS = 15_000

/** "12 lines and 3 calls", of what the router didn't keep. */
function notKept(lines: number, calls: number, t: TFunction) {
  const lineCount = lines > 0 ? t('observe.lineCount', { count: lines, shown: num(lines) }) : ''
  const callCount = calls > 0 ? t('observe.callCount', { count: calls, shown: num(calls) }) : ''
  return lineCount && callCount ? t('observe.droppedOutput', { lines: lineCount, calls: callCount }) : lineCount || callCount
}

/** Rows with the tail's news merged in: new requests in their place by time, and the lines and calls that arrived for ones already shown. */
function merge(old: LogRow[], added: LogRow[], updates: LogUpdate[]) {
  const byId = new Map(updates.map((u) => [u.id, u]))
  const seen = new Set(old.map((r) => r.id))
  const rows = old.map((r) => {
    const u = byId.get(r.id)
    return u ? { ...r, appLines: u.appLines ?? r.appLines, outgoing: u.outgoing ?? r.outgoing } : r
  })
  const fresh = added.filter((r) => !seen.has(r.id))
  if (!fresh.length) return rows
  return [...fresh, ...rows].sort((a, b) => b.time - a.time).slice(0, MAX_ROWS)
}

const makeStartLabels = (t: TFunction): Record<string, string> => ({ warm: say(t('observe.warm'), t('observe.running')), thaw: say(t('observe.quickStart'), t('observe.woken')), cold: say(t('observe.coldStart'), t('observe.started')) })
const makeRegionNames = (t: TFunction): Record<string, string> => ({ 'us-east-1': t('observe.virginia'), 'us-west-1': t('observe.california'), 'eu-central-1': t('observe.frankfurt') })
const statusClass = (v: string) => statusTone(v === '2xx' ? 200 : v === '3xx' ? 301 : v === '4xx' ? 404 : 500)

/**
 * What requests can be narrowed by. Each is its own button under the chart, so
 * a filter is one click away and the ones in use are in view.
 */
type Facet = {
  key: LogFacet
  title: string
  icon: LucideIcon
  teamOnly?: boolean
  /** A project's own: shown on its logs, once the range has any (or one is chosen). */
  projectOnly?: boolean
  /** Shown once the range has any (or one is chosen): what only some projects have. */
  whenUsed?: boolean
  /** Shown once the range has two values or more (or one is chosen): one domain, one method has nothing to choose. */
  whenVaried?: boolean
  text?: (v: string) => string
  label?: (v: string) => ReactNode
}

const makeRequestFacets = (t: TFunction, language: string): Facet[] => {
  const typeLabels = makeTypeLabels(t)
  const servedLabels = makeServedLabels(t)
  const startLabels = makeStartLabels(t)
  const outputLabels = makeOutputLabels(t)
  const regionNames = makeRegionNames(t)
  const cacheLabels = makeCacheLabels(t)
  const middlewareLabels = makeMiddlewareLabels(t)
  const skewLabels = makeSkewLabels(t)
  return [
    {
      key: 'status',
      title: t('observe.status'),
      icon: CircleDot,
      label: (v) => (
        <span className="flex items-center gap-2">
          <Dot className={statusClass(v)} />
          {v}
        </span>
      ),
    },
    {
      key: 'project',
      title: t('projects.project'),
      icon: Boxes,
      teamOnly: true,
      label: (v) => (
        <span className="flex min-w-0 items-center gap-2">
          <ProjectLogo name={v} className="size-5" />
          <span className="truncate">{v}</span>
        </span>
      ),
    },
    { key: 'route', title: t('observe.path'), icon: Waypoints, label: (v) => <span className="font-mono text-xs">{v}</span> },
    { key: 'type', title: t('observe.type'), icon: Shapes, whenVaried: true, text: (v) => typeLabels[v] ?? v },
    { key: 'served', title: t('observe.servedBy'), icon: Server, text: (v) => servedLabels[v] ?? v },
    { key: 'method', title: t('observe.method'), icon: ArrowRightLeft, whenVaried: true, label: (v) => <span className="font-mono text-xs">{v}</span> },
    { key: 'environment', title: t('observe.environment'), icon: Layers, text: (v) => (v === 'production' ? t('observe.production') : t('observe.preview')) },
    // Values are ids; a project's page names them from its deployments (`withDeploymentNames`).
    { key: 'deploy', title: t('observe.deployment'), icon: GitBranch, projectOnly: true, whenVaried: true },
    { key: 'host', title: t('observe.domain'), icon: Link2, whenVaried: true, label: (v) => <span className="truncate font-mono text-xs">{v}</span> },
    { key: 'start', title: t('observe.start'), icon: Zap, text: (v) => startLabels[v] ?? v },
    {
      key: 'output',
      title: t('observe.output'),
      icon: SquareTerminal,
      whenUsed: true,
      text: (v) => outputLabels[v] ?? v,
      label: (v) => (
        <span className="flex items-center gap-2">
          <Dot className={OUTPUT_MARK[v] ?? 'text-neutral'} />
          {outputLabels[v] ?? v}
        </span>
      ),
    },
    { key: 'region', title: t('observe.region'), icon: MapPin, text: (v) => regionNames[v] ?? v, label: (v) => (regionNames[v] ? `${regionNames[v]} (${v})` : v) },
    { key: 'country', title: t('observe.country'), icon: Globe, text: (v) => countryLabel(v, language), label: (v) => `${flag(v)} ${countryLabel(v, language)}` },
    // Its values are keys; the logs page names them from the project's schedules (`withScheduleNames`).
    { key: 'schedule', title: t('observe.schedule'), icon: CalendarClock, projectOnly: true },
    {
      key: 'cache',
      title: t('nav.cache'),
      icon: Database,
      whenUsed: true,
      text: (v) => cacheLabels[v] ?? v,
      label: (v) => (
        <span className="flex items-center gap-2">
          <Tag tone={cacheTone(v)} className="font-mono">
            {cacheShort(v)}
          </Tag>
          <span className="truncate text-muted-foreground">{cacheLabels[v] ?? ''}</span>
        </span>
      ),
    },
    { key: 'middleware', title: t('observe.middleware'), icon: RouteIcon, whenUsed: true, text: (v) => middlewareLabels[v] ?? v },
    { key: 'skew', title: t('observe.skewProtection'), icon: Pin, whenUsed: true, text: (v) => skewLabels[v] ?? v },
  ]
}

/** The Schedule facet with each key's label (a named schedule's name, a cron's path), where the project's schedules are known. */
function withScheduleNames(f: Facet, names: Map<string, { label: string; cron: boolean }>): Facet {
  if (f.key !== 'schedule') return f
  const text = (v: string) => names.get(v)?.label ?? v
  return {
    ...f,
    text,
    label: (v) => <span className={cn('truncate', names.get(v)?.cron !== false && 'font-mono text-xs')}>{text(v)}</span>,
  }
}

/**
 * The Project facet with each project by the name it's shown by. Its values
 * stay ids: they're what the filter sends and the address keeps.
 */
function withProjectNames(f: Facet, title: (id: string) => string): Facet {
  if (f.key !== 'project') return f
  return {
    ...f,
    text: title,
    label: (v) => (
      <span className="flex min-w-0 items-center gap-2">
        <ProjectLogo name={v} className="size-5" />
        <span className="truncate">{title(v)}</span>
      </span>
    ),
  }
}

/**
 * The Deployment facet with each deployment as its short id and what it is: production now,
 * its Git branch, or its target. Its values stay ids.
 */
function withDeploymentNames(f: Facet, deployments: Map<string, Deployment>, t: TFunction): Facet {
  if (f.key !== 'deploy') return f
  const what = (v: string) => {
    const d = deployments.get(v)
    return !d ? '' : d.current ? t('observe.production') : (d.git?.branch ?? (d.target === 'production' ? t('observe.earlierProduction') : t('observe.preview')))
  }
  return {
    ...f,
    text: (v) => [v.slice(0, 8), what(v)].filter(Boolean).join(' · '),
    label: (v) => (
      <span className="flex min-w-0 items-center gap-2">
        <span className="font-mono text-xs">{v.slice(0, 8)}</span>
        <span className="truncate text-muted-foreground">{what(v)}</span>
      </span>
    ),
  }
}

/** What a link into the logs may choose: the view, the range, filters, the search, a request to open, and one deployment's requests only. */
export type LogsStart = { view?: LogView; range?: LogRange; facets?: Partial<Record<LogFacet, string[]>>; text?: string; open?: { id: string; at: number }; deployment?: string }

/** The filters a page starts with, as the queries key them (the route's loader asks for the same): Requests unless the link says otherwise. */
export function startFilters(start?: LogsStart): LogFilters {
  const text = start?.text?.trim()
  return {
    ...(start?.facets ?? {}),
    ...(text ? { q: text } : {}),
    ...(start?.deployment ? { deployment: start.deployment } : {}),
    ...(start?.view === 'all' || start?.view === 'runtime' ? {} : { view: 'requests' as const }),
  }
}

/** The Runtime logs view's filters a page starts with (the route's loader asks for the same). */
export function startLineFilters(start?: LogsStart): LineFilters {
  const text = start?.text?.trim()
  return { ...(text ? { q: text } : {}), ...(start?.deployment ? { deployment: start.deployment } : {}) }
}

/** A view a link may name. */
export const viewOf = (v: unknown): LogView | undefined => (v === 'requests' || v === 'all' || v === 'runtime' ? v : undefined)

/** The smallest range that reaches back to `at`, for a link to a request. */
export function rangeFor(at: number, now: number): LogRange {
  return ((Object.keys(LOG_RANGES) as LogRange[]).find((k) => now - at < LOG_RANGES[k].ms - 60_000) ?? '24h') as LogRange
}

function useMinWidth(px: number) {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${px}px)`)
    const on = () => setOk(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [px])
  return ok
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** True while `on`, and for at least `ms` after it began: a read that takes 40 ms still shows its spinner turn. */
function useLinger(on: boolean, ms: number) {
  const [shown, setShown] = useState(on)
  const since = useRef(0)
  useEffect(() => {
    if (on) {
      since.current = Date.now()
      setShown(true)
      return
    }
    const t = setTimeout(() => setShown(false), Math.max(0, ms - (Date.now() - since.current)))
    return () => clearTimeout(t)
  }, [on, ms])
  return shown
}

/**
 * `embedded`: inside another page (a deployment's Logs tab), as a box of its own
 * height, its deployment fixed rather than a filter that can be cleared.
 */
export function LogsExplorer({ project, start, embedded, onView }: { project?: string; start?: LogsStart; embedded?: boolean; onView?: (view: LogView) => void }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const views = makeViews(t)
  const requestSeries: Series[] = [
    { key: 'ok', label: t('observe.okHttp'), color: 'var(--series)' },
    { key: 'client', label: '4xx', color: 'var(--warning)' },
    { key: 'server', label: '5xx', color: 'var(--error)' },
  ]
  const requestFacets = makeRequestFacets(t, i18n.language)
  const servedLabels = makeServedLabels(t)
  const servedShortLabels = makeServedShortLabels(t)
  const middlewareLabels = makeMiddlewareLabels(t)
  const imageResults = makeImageResults(t)
  const [range, setRange] = useState<LogRange>(start?.range ?? '1h')
  const [sel, setSel] = useState<LogWindow | null>(null)
  const [facets, setFacets] = useState<Partial<Record<LogFacet, string[]>>>(start?.facets ?? {})
  const [text, setText] = useState(start?.text ?? '')
  // Off until asked for: the list is read once, and Live keeps it following.
  const [live, setLive] = useState(false)
  const [selected, setSelected] = useState<LogRow | null>(null)
  const title = useProjectTitles()
  const q_ = useDebounced(text.trim(), 300)
  const [deployment, setDeployment] = useState(start?.deployment)
  // The view: the link's, or the one picked here; else Requests.
  const [picked, setPicked] = useState<LogView | undefined>(start?.view)
  const view: LogView = picked ?? 'requests'
  const runtime = view === 'runtime'
  const pickView = (v: LogView) => {
    setPicked(v)
    setSel(null)
    setSelected(null)
    // What answered a request is a choice of All traffic's; Requests has only the app's own.
    if (v === 'requests') setFacets((f) => ({ ...f, served: f.served?.filter(isRan).length ? f.served.filter(isRan) : undefined }))
    onView?.(v)
  }
  const filters: LogFilters = useMemo(
    () => ({ ...facets, ...(q_ ? { q: q_ } : {}), ...(deployment ? { deployment } : {}), ...(view === 'requests' ? { view: 'requests' as const } : {}) }),
    [facets, q_, deployment, view],
  )
  const following = live && !sel
  const wide = useMinWidth(1280)

  const statsQuery = useQuery({
    ...q.logStats(project, range, filters, sel),
    enabled: !runtime,
    placeholderData: keepPreviousData,
    refetchInterval: following && !runtime ? (range === '30m' || range === '1h' ? 5_000 : 30_000) : false,
  })
  const firstQuery = useQuery({ ...q.logs(project, range, filters, sel), enabled: !runtime, placeholderData: keepPreviousData })
  const lines = useLines({ project, range, sel, q: q_, deployment, following, on: runtime })
  const [openLine, setOpenLine] = useState<string | null>(null)
  /** A line's request, in the panel: read by its id around when it was printed. */
  const openLineRequest = (l: LogLine) => {
    setOpenLine(l.id)
    if (!l.request) return setSelected(null)
    const at = l.source?.time ?? l.time
    fetchLogs({ data: { project: l.project, sel: { from: l.time - 60_000, to: at + 15 * 60_000 }, filters: { q: l.request }, limit: 5 } })
      .then((res) => setSelected(res.rows.find((r) => r.id === l.request) ?? null))
      .catch(() => setSelected(null))
  }
  // The server draws placeholders; the data streamed after them is only used
  // once the page has hydrated, so the first render in the browser matches.
  const hydrated = useHydrated()
  const stats = hydrated ? statsQuery : { ...statsQuery, data: undefined }
  const first = hydrated ? firstQuery : { ...firstQuery, data: undefined, isPending: true }

  // A link to one request (a schedule's run) opens it, whether or not the list has it. Read once: the page is keyed by its link.
  const [opening] = useState(start?.open)
  useEffect(() => {
    if (!opening) return
    let gone = false
    fetchLogs({ data: { project, sel: { from: opening.at - 2 * 60_000, to: opening.at + 1 }, filters: { q: opening.id }, limit: 5 } })
      .then((res) => {
        const row = res.rows.find((r) => r.id === opening.id)
        if (row && !gone) setSelected(row)
      })
      .catch(() => {
        // The list is still there to look through.
      })
    return () => {
      gone = true
    }
  }, [project, opening])

  // The project's schedules name the Schedule facet's keys; asked only once the range has runs.
  const scheduleValues = statsQuery.data?.facets.schedule?.length ?? 0
  const schedulesQuery = useQuery({ ...q.schedules(project ?? ''), enabled: !!project && (scheduleValues > 0 || !!facets.schedule?.length), refetchInterval: false, retry: false })
  const scheduleNames = useMemo(
    () => new Map((schedulesQuery.data?.list.schedules ?? []).map((x) => [x.key, { label: x.label, cron: x.kind === 'cron' }])),
    [schedulesQuery.data],
  )
  // The project's deployments name the Deployment facet's ids; asked only once the range has two.
  const deployValues = statsQuery.data?.facets.deploy?.length ?? 0
  const deploymentsQuery = useQuery({ ...q.deployments(project), enabled: !!project && (deployValues > 1 || !!facets.deploy?.length), refetchInterval: false, staleTime: 60_000 })
  const deploymentNames = useMemo(() => new Map((deploymentsQuery.data?.deployments ?? []).map((d) => [d.id, d])), [deploymentsQuery.data])

  const [rows, setRows] = useState<LogRow[]>(first.data?.rows ?? [])
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [exhausted, setExhausted] = useState(false)
  const [tailing, setTailing] = useState(false)
  // The server's clock at the last read, and the rows as the tail's timer sees them.
  const polled = useRef(first.data?.now ?? 0)
  const shown = useRef(rows)
  shown.current = rows

  useEffect(() => {
    if (!first.data) return
    setRows(first.data.rows)
    setExhausted(first.data.rows.length < 100)
    setFresh(new Set())
    polled.current = first.data.now
  }, [first.data])

  // Live tail, every 2 s, the cadence Vector ships logs to ClickHouse. Each poll
  // names the rows it has from the last `TAIL_WINDOW_MS` and gets back the
  // requests in that window it lacks, and the lines and calls that have arrived
  // since for the ones it has. Without Live, it only fills in the rows that were
  // seconds old when they were read, then stops.
  useEffect(() => {
    if (!first.data || runtime) return
    let stop = false
    let busy = false
    const id = setInterval(async () => {
      if (busy) return
      const cur = shown.current
      // A full list ends at its oldest row: older requests would only be cut off again.
      const from = Math.max(polled.current - TAIL_WINDOW_MS, cur.length >= MAX_ROWS ? cur[cur.length - 1].time : 0)
      const known = cur.filter((r) => r.time > from)
      if (!following && !known.length) return clearInterval(id)
      busy = true
      setTailing(true)
      try {
        const res = await tailLogs({ data: { project, from, known: packKnown(known, from), discover: following, filters } })
        if (stop) return
        polled.current = res.now
        if (!res.rows.length && !res.updates.length) return
        if (res.rows.length) setFresh(new Set(res.rows.map((r) => r.id)))
        setRows((old) => merge(old, res.rows, res.updates))
      } catch {
        // A poll that failed is asked again by the next: the window reaches back past it.
      } finally {
        busy = false
        if (!stop) setTailing(false)
      }
    }, TAIL_MS)
    return () => {
      stop = true
      setTailing(false)
      clearInterval(id)
    }
  }, [following, project, filters, first.data, runtime])

  const loadOlder = async () => {
    const oldest = rows[rows.length - 1]
    if (!oldest) return
    setLoadingOlder(true)
    try {
      const res = await fetchLogs({ data: { project, range, sel, filters, before: oldest.time - 1, limit: 100 } })
      if (res.rows.length < 100) setExhausted(true)
      setRows((old) => {
        const seen = new Set(old.map((r) => r.id))
        return [...old, ...res.rows.filter((r) => !seen.has(r.id))]
      })
    } finally {
      setLoadingOlder(false)
    }
  }

  /** Read the list and the chart again, up to now: works with Live off too. */
  const refresh = () => {
    if (runtime) return lines.refresh()
    void statsQuery.refetch()
    void firstQuery.refetch()
  }
  // The refresh icon turns while something is read: the tail's polls only while Live follows (with
  // Live off, the quiet fill-in of rows seconds old when read isn't shown).
  const reading = useLinger(runtime ? lines.reading : (tailing && following) || statsQuery.isFetching || firstQuery.isFetching || loadingOlder, 500)

  const toggle = (k: LogFacet, v: string, on: boolean) =>
    setFacets((f) => {
      const cur = f[k] ?? []
      const next = on ? [...cur, v] : cur.filter((x) => x !== v)
      return { ...f, [k]: next.length ? next : undefined }
    })
  const filtering = (runtime ? Object.values(lines.facets).some((v) => v?.length) : Object.values(facets).some((v) => v?.length)) || !!sel || (!!deployment && !embedded)
  // The selected row as the list has it now: its lines may have arrived since it was clicked.
  const open = selected && (rows.find((r) => r.id === selected.id) ?? selected)
  const s = stats.data
  const errPct = s && s.total ? (s.errors / s.total) * 100 : 0

  /** The request above or below the open one; the list scrolls to keep it in view. */
  const step = useCallback((by: number) => {
    const cur = shown.current
    setSelected((x) => {
      if (!x) return x
      const next = cur[cur.findIndex((r) => r.id === x.id) + by]
      if (!next) return x
      requestAnimationFrame(() => document.getElementById(`log-${next.id}`)?.scrollIntoView({ block: 'nearest' }))
      return next
    })
  }, [])
  const openId = open?.id
  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(el.tagName) || el.isContentEditable || el.closest('[role="menu"],[role="dialog"],[role="listbox"]')) return
      if (e.key === 'ArrowDown' || e.key === 'j') (e.preventDefault(), step(1))
      else if (e.key === 'ArrowUp' || e.key === 'k') (e.preventDefault(), step(-1))
      else if (e.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId, step])
  const at = open && !runtime ? rows.findIndex((r) => r.id === open.id) : -1
  const nav = {
    onPrev: at > 0 ? () => step(-1) : undefined,
    onNext: at >= 0 && at < rows.length - 1 ? () => step(1) : undefined,
    onClose: () => (setSelected(null), setOpenLine(null)),
  }

  return (
    <div className={cn('flex min-h-[560px] min-w-0', embedded ? 'h-[min(calc(100dvh-var(--chrome)-5rem),880px)]' : 'h-[calc(100dvh-var(--chrome))]')}>
      <div className="flex min-w-0 flex-1 flex-col">
        <h1 className="sr-only">{t('nav.logs')}</h1>
        <div className="shrink-0 border-b px-4 pt-4 pb-3 md:px-8">
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="min-w-[200px] flex-1">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={runtime ? t('observe.searchOutput') : project ? t('observe.searchProjectLogs') : t('observe.searchAllLogs')}
                aria-label={t('observe.searchLogs')}
              />
              {text && (
                <InputGroupAddon align="inline-end">
                  <button type="button" onClick={() => setText('')} aria-label={t('observe.clearSearch')} className="text-muted-foreground hover:text-foreground">
                    <X className="size-4" />
                  </button>
                </InputGroupAddon>
              )}
            </InputGroup>
            <Select value={view} onValueChange={(v) => pickView(v as LogView)}>
              <SelectTrigger className="w-44" aria-label={t('observe.view')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" className="min-w-64">
                {views.map((v) => (
                  <SelectItem key={v.key} value={v.key} title={v.help}>
                    <v.icon className="text-muted-foreground" />
                    {v.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={range}
              onValueChange={(v) => {
                setRange(v as LogRange)
                setSel(null)
              }}
            >
              <SelectTrigger className="w-44" aria-label={t('observe.window')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.keys(LOG_RANGES).map((k) => (
                  <SelectItem key={k} value={k}>
                    {t(`observe.range_${k}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              aria-pressed={following}
              disabled={!!sel}
              onClick={() => setLive((on) => !on)}
              title={sel ? t('observe.clearRangeToFollow') : following ? t('observe.followingRequests') : t('observe.pausedRequests')}
              className={cn(following && 'border-signal-line bg-signal-soft text-signal-ink hover:bg-signal-soft')}
            >
              <Dot className={following ? 'text-signal-mark' : 'text-neutral'} pulse={following} />
              {t('observe.live')}
            </Button>
            <Button variant="outline" size="icon" onClick={refresh} aria-label={t('observe.refresh')} title={t('observe.refresh')}>
              <RefreshCw className={cn('text-muted-foreground', reading && 'animate-spin text-foreground')} />
            </Button>
          </div>

          {runtime ? (
            <LinesHeader lines={lines} project={project} title={title} sel={sel} setSel={setSel} />
          ) : (
          <>
          <div className={cn('mt-3 transition-opacity', stats.isFetching && !stats.isRefetching && 'opacity-70')}>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              {s ? (
                <span className="tnum">
                  <Trans i18nKey="observe.requestLogSummary" components={{ amount: <span className="font-medium text-foreground" />, rate: <span className={cn(errPct >= 1 && 'font-medium text-error')} /> }} values={{ total: compact(s.total), range: sel ? t('observe.inSelectedRange') : '', errors: rate(errPct) }} />
                  {!sel && <span className="hidden text-subtle lg:inline"> {t('observe.chartZoom')}</span>}
                </span>
              ) : (
                <Bone className="h-3 w-52" />
              )}
              <Legend series={requestSeries} />
            </div>
            {s ? <Timeline buckets={s.buckets} bucketMs={s.bucketMs} selection={sel} onSelect={setSel} series={requestSeries} /> : <ChartSkeleton height={104} bars={60} />}
          </div>
          </>
          )}

          <FilterRow>
            {runtime && <LineFacetButtons lines={lines} project={project} title={title} />}
            {!runtime && requestFacets.filter(
              (f) =>
                !(project && f.teamOnly) &&
                !(f.projectOnly && !project) &&
                !(f.key === 'region' && onServer) &&
                !((f.projectOnly || f.whenUsed) && !s?.facets[f.key]?.length && !facets[f.key]?.length) &&
                !(f.whenVaried && (s?.facets[f.key]?.length ?? 0) < 2 && !facets[f.key]?.length),
            ).map((f) => (
              <FacetButton
                key={f.key}
                facet={withDeploymentNames(withProjectNames(withScheduleNames(f, scheduleNames), title), deploymentNames, t)}
                chosen={facets[f.key] ?? []}
                values={s?.facets[f.key] ?? []}
                onToggle={(v, on) => toggle(f.key, v, on)}
                onClear={() => setFacets((cur) => ({ ...cur, [f.key]: undefined }))}
              />
            ))}
            {sel && (
              <span className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-signal-line bg-signal-soft pr-1 pl-3 text-sm whitespace-nowrap text-signal-ink">
                <span className="tnum">
                  {t('observe.timeRange', { from: hourMin(sel.from), to: hourMin(sel.to) })}
                </span>
                <button type="button" onClick={() => setSel(null)} aria-label={t('observe.clearSelectedRange')} className="flex size-6 items-center justify-center rounded-full hover:bg-foreground/10">
                  <X className="size-3.5" />
                </button>
              </span>
            )}
            {deployment && !embedded && (
              <span className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-signal-line bg-signal-soft pr-1 pl-3 text-sm whitespace-nowrap text-signal-ink">
                {t('observe.deployment')} <span className="font-mono text-xs">{deployment}</span>
                <button type="button" onClick={() => setDeployment(undefined)} aria-label={t('observe.showAllDeploymentRequests')} className="flex size-6 items-center justify-center rounded-full hover:bg-foreground/10">
                  <X className="size-3.5" />
                </button>
              </span>
            )}
            {filtering && (
              <button
                type="button"
                onClick={() => {
                  setFacets({})
                  lines.setFacets({})
                  setSel(null)
                  if (!embedded) setDeployment(undefined)
                }}
                className="ml-1 shrink-0 text-sm whitespace-nowrap text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                {t('observe.clearFilters')}
              </button>
            )}
          </FilterRow>
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          {runtime ? (
            <LinesTable lines={lines} project={project} title={title} openLine={openLine} onOpen={openLineRequest} />
          ) : (
          <div className="scroll-thin min-h-0 flex-1 overflow-auto">
            <table className="w-full table-fixed border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 bg-background">
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="w-[132px] py-2 pr-2 pl-4 font-medium md:pl-8">{t('observe.timeUtc')}</th>
                  <th className="w-[64px] px-2 py-2 font-medium">{t('observe.status')}</th>
                  {!project && <th className="hidden w-[150px] px-2 py-2 font-medium sm:table-cell">{t('projects.project')}</th>}
                  {view === 'all' && <th className="hidden w-[124px] px-2 py-2 font-medium md:table-cell">{t('observe.servedBy')}</th>}
                  <th className="px-2 py-2 font-medium">{t('observe.request')}</th>
                  <th className={cn('w-[34%] px-2 py-2 font-medium', open ? 'hidden 2xl:table-cell' : 'hidden lg:table-cell')}>{t('observe.message')}</th>
                  <th className="w-[92px] px-2 py-2 pr-4 text-right font-medium md:pr-8">{t('observe.duration')}</th>
                </tr>
              </thead>
              <tbody>
                {first.isPending && rows.length === 0 && <RowsSkeleton showProject={!project} served={view === 'all'} />}
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    id={`log-${r.id}`}
                    onClick={() => setSelected((x) => (x?.id === r.id ? null : r))}
                    aria-selected={open?.id === r.id}
                    className={cn(
                      'cursor-pointer scroll-mt-9 border-b border-border/50 transition-colors hover:bg-muted/50',
                      open?.id === r.id && 'bg-muted shadow-[inset_2px_0_0_var(--signal-mark)] hover:bg-muted',
                      fresh.has(r.id) && 'row-enter',
                    )}
                  >
                    <td className="tnum py-2 pr-2 pl-4 font-mono text-xs whitespace-nowrap text-muted-foreground md:pl-8">{clockMs(r.time)}</td>
                    <td className="px-2 py-2">
                      <HttpStatus code={r.status} />
                    </td>
                    {!project && (
                      <td className="hidden px-2 py-2 sm:table-cell">
                        <span className="flex min-w-0 items-center gap-2">
                          <ProjectLogo name={r.project} className="size-5" />
                          <span className="truncate font-medium">{title(r.project)}</span>
                        </span>
                      </td>
                    )}
                    {view === 'all' && (
                      <td className="hidden px-2 py-2 md:table-cell">
                        <span className="flex min-w-0 items-center gap-2 text-xs" title={servedLabels[servedBy(r.outcome)]}>
                          <Dot className={SERVED_MARK[servedBy(r.outcome)] ?? 'text-neutral'} />
                          <span className="truncate">{servedShortLabels[servedBy(r.outcome)] ?? servedLabels[servedBy(r.outcome)] ?? servedBy(r.outcome)}</span>
                        </span>
                      </td>
                    )}
                    <td className="max-w-0 px-2 py-2">
                      <div className="flex min-w-0 items-baseline gap-2">
                        <span className="w-8 shrink-0 font-mono text-2xs font-medium text-muted-foreground">{r.method}</span>
                        <RequestPath r={r} />
                        {view === 'requests' && r.outcome === 'cache' && (
                          <span className="inline-flex shrink-0 items-center gap-1 self-center text-2xs text-muted-foreground" title={t(onServer ? 'observe.cachedServerTip' : 'observe.cachedFunctionTip', { status: r.cache ? ` (${r.cache})` : '' })}>
                            <Database className="size-3.5 text-success" />
                            <span className="hidden sm:inline">{t('observe.cached')}</span>
                          </span>
                        )}
                        {r.middleware && (
                          <span className={cn('inline-flex shrink-0 items-center gap-1 self-center text-2xs', middlewareFailed(r.middleware) ? 'text-error' : 'text-muted-foreground')} title={r.middlewareMs == null
                            ? t('observe.middlewareTip', { result: middlewareLabels[r.middleware] ?? r.middleware })
                            : t('observe.middlewareTimedTip', { result: middlewareLabels[r.middleware] ?? r.middleware, ms: r.middlewareMs })}>
                            <RouteIcon className="size-3.5 text-signal-mark" />
                            <span className="tnum hidden sm:inline">{r.middlewareMs != null ? `${r.middlewareMs} ms` : middlewareLabels[r.middleware]}</span>
                          </span>
                        )}
                        {r.skew === 'pinned' && (
                          <span className="inline-flex shrink-0 items-center gap-1 self-center text-2xs text-muted-foreground" title={t('observe.pinnedTip', { deployment: r.deployment })}>
                            <Pin className="size-3.5 text-signal-mark" />
                            <span className="hidden sm:inline">{t('observe.pinned')}</span>
                          </span>
                        )}
                        {r.schedule && (
                          <span className="inline-flex shrink-0 items-center gap-1 self-center text-2xs text-muted-foreground" title={t('observe.scheduleRunTip', { name: scheduleNames.get(r.schedule)?.label ?? r.schedule })}>
                            <CalendarClock className="size-3.5 text-signal-mark" />
                            <span className="hidden sm:inline">{r.scheduleRun?.startsWith('manual-') ? t('observe.runNow') : t('observe.schedule')}</span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className={cn('max-w-0 truncate px-2 py-2 font-mono text-xs text-muted-foreground', open ? 'hidden 2xl:table-cell' : 'hidden lg:table-cell')}>
                      {imageOf(r, t) ? (
                        <span className="font-sans">{imageResults[r.outcome] ?? r.outcome}</span>
                      ) : r.appLines[0] ? (
                        <span className={cn(r.appLines[0].stream === 'stderr' && 'text-error')}>{r.appLines[0].line}</span>
                      ) : r.linesDropped ? (
                        <span className="text-subtle">{t('observe.notKept', { output: t('observe.lineCount', { count: r.linesDropped, shown: num(r.linesDropped) }) })}</span>
                      ) : (
                        <span className="text-subtle">—</span>
                      )}
                    </td>
                    <td className={cn('tnum px-2 py-2 pr-4 text-right whitespace-nowrap md:pr-8', r.totalMs > 3_000 && 'font-medium text-warning')}>{ms(r.totalMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && !first.isFetching && (
              <div className="px-4 py-20 text-center">
                {view === 'requests' && !filtering && !q_ ? (
                  <>
                    <p className="text-sm font-medium">{t('observe.noCodeRan')}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {t('observe.allTrafficEmptyHint')}{' '}
                      <button type="button" onClick={() => pickView('all')} className="font-medium text-signal-ink underline-offset-4 hover:underline">
                        {t('observe.seeAllTraffic')}
                      </button>
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium">{t('observe.noMatchingRequests')}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{t('observe.broadenLogFilters')}</p>
                  </>
                )}
              </div>
            )}
            {rows.length > 0 && (
              <div className="flex justify-center p-3">
                {exhausted ? (
                  <p className="text-xs text-subtle">{t('observe.noOlderRequests')}</p>
                ) : (
                  <Button size="sm" variant="outline" onClick={loadOlder} disabled={loadingOlder}>
                    {loadingOlder ? t('observe.loadingBusy') : t('common.more')}
                  </Button>
                )}
              </div>
            )}
          </div>
          )}
          {open && wide && <OutputDock key={open.id} row={open} />}
        </div>
      </div>

      {open && wide && (
        <aside className="flex w-[420px] shrink-0 flex-col border-l bg-card" aria-label={t('observe.requestDetails')}>
          <RequestHeader row={open} {...nav} />
          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
            <RequestFacts row={open} showProject={!project} />
          </div>
        </aside>
      )}
      <Sheet open={!!open && !wide} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full gap-0 p-0 sm:max-w-lg" showCloseButton={false}>
          <SheetHeader className="sr-only">
            <SheetTitle>{t('observe.requestDetails')}</SheetTitle>
          </SheetHeader>
          {open && (
            <>
              <RequestHeader row={open} {...nav} />
              <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
                <OutputDock key={open.id} row={open} inline />
                <RequestFacts row={open} showProject={!project} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}

/**
 * What a row asked for: its path, or, for an image the routers resized or
 * served from what they keep, the picture and the width, a line of its own.
 */
function RequestPath({ r }: { r: LogRow }) {
  const { t } = useTranslation()
  const image = imageOf(r, t)
  // A TanStack Start server function, called by its id: the id cut short, and what it is.
  const fn = /^\/_serverFn\/([0-9a-f]{12,})/.exec(r.path)
  if (fn)
    return (
      <span className="flex min-w-0 items-baseline gap-2" title={r.path}>
        <span className="truncate font-mono text-xs">
          /_serverFn/{fn[1].slice(0, 8)}
          <span className="text-subtle">…</span>
        </span>
        <span className="hidden shrink-0 self-center text-2xs text-muted-foreground sm:inline">{t('observe.serverFunction')}</span>
      </span>
    )
  if (!image) return <span className="truncate font-mono text-xs">{r.path}</span>
  return (
    <span className="flex min-w-0 items-baseline gap-1.5" title={`${r.path}${r.query}`}>
      <ImageIcon className={cn('size-3.5 shrink-0 self-center', r.outcome === 'image_miss' || r.outcome === 'image_stale' ? 'text-signal-mark' : 'text-muted-foreground')} aria-hidden />
      <span className="truncate font-mono text-xs">{image.name}</span>
      {image.width && <span className="tnum hidden shrink-0 font-mono text-2xs text-muted-foreground sm:inline">{image.width}w</span>}
      {(r.outcome === 'image_miss' || r.outcome === 'image_stale') && <span className="hidden shrink-0 text-2xs text-signal-ink sm:inline">{t('observe.resized')}</span>}
    </span>
  )
}

/** Table rows shaped like requests, while the first page of them loads. */
function RowsSkeleton({ showProject, served }: { showProject: boolean; served?: boolean }) {
  return (
    <>
      {Array.from({ length: 14 }, (_, i) => (
        <tr key={i} className="border-b border-border/50" aria-hidden>
          <td className="py-3 pr-2 pl-4 md:pl-8">
            <Bone className="h-3 w-20" />
          </td>
          <td className="px-2 py-3">
            <Bone className="h-3 w-8" />
          </td>
          {showProject && (
            <td className="hidden px-2 py-3 sm:table-cell">
              <Bone className="h-3 w-16" />
            </td>
          )}
          {served && (
            <td className="hidden px-2 py-3 md:table-cell">
              <Bone className="h-3 w-14" />
            </td>
          )}
          <td className="px-2 py-3">
            <Bone className={cn('h-3', ['w-3/5', 'w-2/5', 'w-4/5', 'w-1/2', 'w-2/3'][i % 5])} />
          </td>
          <td className="hidden px-2 py-3 lg:table-cell">
            <Bone className={cn('h-3 opacity-60', ['w-2/3', 'w-1/3', 'w-1/2', 'w-3/4'][i % 4])} />
          </td>
          <td className="px-2 py-3 pr-4 md:pr-8">
            <Bone className="ml-auto h-3 w-10" />
          </td>
        </tr>
      ))}
    </>
  )
}

/* ── printed lines (the Runtime logs view) ───────────────────── */

const MAX_LINES = 1_000
const LINE_PAGE = 200
const LEVEL_MARK: Record<string, string> = { info: 'text-neutral', warning: 'text-warning', error: 'text-error' }

/**
 * The Runtime logs view's data: the chart and its counts, the newest lines, Load
 * more, and the live tail. The tail asks for the lines since a little before the
 * newest it has (each router sends its batches apart) and adds the ones it lacks.
 */
function useLines(o: { project?: string; range: LogRange; sel: LogWindow | null; q: string; deployment?: string; following: boolean; on: boolean }) {
  const [facets, setFacets] = useState<Partial<Record<LineFacet, string[]>>>({})
  const filters: LineFilters = useMemo(() => ({ ...facets, ...(o.q ? { q: o.q } : {}), ...(o.deployment ? { deployment: o.deployment } : {}) }), [facets, o.q, o.deployment])
  const statsQuery = useQuery({
    ...q.lineStats(o.project, o.range, filters, o.sel),
    enabled: o.on,
    placeholderData: keepPreviousData,
    refetchInterval: o.on && o.following ? (o.range === '30m' || o.range === '1h' ? 5_000 : 30_000) : false,
  })
  const firstQuery = useQuery({ ...q.lines(o.project, o.range, filters, o.sel), enabled: o.on, placeholderData: keepPreviousData })
  const hydrated = useHydrated()
  const stats = hydrated ? statsQuery.data : undefined
  const first = hydrated ? firstQuery.data : undefined
  const [rows, setRows] = useState<LogLine[]>([])
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const [exhausted, setExhausted] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [tailing, setTailing] = useState(false)
  const shown = useRef(rows)
  shown.current = rows

  useEffect(() => {
    if (!first) return
    setRows(first.lines)
    setExhausted(first.lines.length < LINE_PAGE)
    setFresh(new Set())
  }, [first])

  useEffect(() => {
    if (!o.on || !o.following || !first) return
    let stop = false
    let busy = false
    const id = setInterval(async () => {
      if (busy) return
      busy = true
      setTailing(true)
      try {
        const since = (shown.current[0]?.time ?? first.now - 60_000) - TAIL_WINDOW_MS
        const res = await fetchLines({ data: { project: o.project, range: o.range, since, limit: 500, filters } })
        if (stop) return
        const seen = new Set(shown.current.map((l) => l.id))
        const added = res.lines.filter((l) => !seen.has(l.id))
        if (!added.length) return
        setFresh(new Set(added.map((l) => l.id)))
        setRows((old) => [...added, ...old].sort((a, b) => b.us - a.us).slice(0, MAX_LINES))
      } catch {
        // The next poll reaches back past this one.
      } finally {
        busy = false
        if (!stop) setTailing(false)
      }
    }, TAIL_MS)
    return () => {
      stop = true
      setTailing(false)
      clearInterval(id)
    }
  }, [o.on, o.following, o.project, o.range, filters, first])

  const loadOlder = async () => {
    const oldest = rows[rows.length - 1]
    if (!oldest) return
    setLoadingOlder(true)
    try {
      const res = await fetchLines({ data: { project: o.project, range: o.range, sel: o.sel, filters, beforeUs: oldest.us, limit: LINE_PAGE } })
      if (res.lines.length < LINE_PAGE) setExhausted(true)
      setRows((old) => {
        const seen = new Set(old.map((l) => l.id))
        return [...old, ...res.lines.filter((l) => !seen.has(l.id))]
      })
    } finally {
      setLoadingOlder(false)
    }
  }
  const refresh = () => {
    void statsQuery.refetch()
    void firstQuery.refetch()
  }
  const toggle = (k: LineFacet, v: string, on: boolean) =>
    setFacets((f) => {
      const cur = f[k] ?? []
      const next = on ? [...cur, v] : cur.filter((x) => x !== v)
      return { ...f, [k]: next.length ? next : undefined }
    })
  return {
    stats,
    statsFetching: statsQuery.isFetching && !statsQuery.isRefetching,
    rows,
    fresh,
    pending: firstQuery.isPending || !first,
    fetching: firstQuery.isFetching,
    exhausted,
    loadingOlder,
    loadOlder,
    refresh,
    reading: (tailing && o.following) || statsQuery.isFetching || firstQuery.isFetching || loadingOlder,
    facets,
    setFacets,
    toggle,
    filtered: Object.values(facets).some((v) => v?.length) || !!o.q,
  }
}
type Lines = ReturnType<typeof useLines>

/** The Runtime logs view's count line and chart: lines by level over time. */
function LinesHeader({ lines, sel, setSel }: { lines: Lines; project?: string; title: (id: string) => string; sel: LogWindow | null; setSel: (s: LogWindow | null) => void }) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const lineSeries = makeLineSeries(t)
  const s = lines.stats
  const buckets = useMemo(() => s?.buckets.map((b) => ({ t: b.t, ok: b.info, client: b.warning, server: b.error })), [s])
  return (
    <div className={cn('mt-3 transition-opacity', lines.statsFetching && 'opacity-70')}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {s ? (
          <span className="tnum">
            <Trans i18nKey="observe.runtimeLogSummary" components={{ amount: <span className="font-medium text-foreground" />, error: <span className={cn(s.errors > 0 && 'font-medium text-error')} /> }} values={{ lines: t('observe.lineCount', { count: s.total, shown: compact(s.total) }), range: sel ? t('observe.inSelectedRange') : '', errors: t('observe.errorCount', { count: s.errors, shown: num(s.errors) }) }} />
            {!sel && <span className="hidden text-subtle lg:inline"> {t('observe.chartZoom')}</span>}
          </span>
        ) : (
          <Bone className="h-3 w-52" />
        )}
        <Legend series={lineSeries} />
      </div>
      {s && buckets ? <Timeline buckets={buckets} bucketMs={s.bucketMs} selection={sel} onSelect={setSel} series={lineSeries} /> : <ChartSkeleton height={104} bars={60} />}
    </div>
  )
}

/** The Runtime logs view's filters: the level, and on the team's page the project. */
function LineFacetButtons({ lines, project, title }: { lines: Lines; project?: string; title: (id: string) => string }) {
  const { t, i18n } = useTranslation()
  const levelLabels = makeLevelLabels(t)
  const requestFacets = makeRequestFacets(t, i18n.language)
  const s = lines.stats
  const level: Facet = {
    key: 'status',
    title: t('observe.level'),
    icon: CircleDot,
    text: (v) => levelLabels[v] ?? v,
    label: (v) => (
      <span className="flex items-center gap-2">
        <Dot className={LEVEL_MARK[v] ?? 'text-neutral'} />
        {levelLabels[v] ?? v}
      </span>
    ),
  }
  const projectFacet = withProjectNames(requestFacets.find((f) => f.key === 'project')!, title)
  const programFacet: Facet = {
    key: 'served',
    title: t('observe.program'),
    icon: SquareTerminal,
    text: (v) => v || t('observe.theApp'),
    label: (v) => (v ? <span className="truncate font-mono text-xs">{v}</span> : t('observe.theApp')),
  }
  const programs = s?.facets.program ?? []
  // Every level is listed, with what this range has of it, so Error is a click away even at none.
  const levels = ['error', 'warning', 'info'].map((value) => ({ value, count: s?.facets.level.find((x) => x.value === value)?.count ?? 0 }))
  return (
    <>
      <FacetButton facet={level} chosen={lines.facets.level ?? []} values={levels} onToggle={(v, on) => lines.toggle('level', v, on)} onClear={() => lines.setFacets((f) => ({ ...f, level: undefined }))} />
      {!project && (
        <FacetButton
          facet={projectFacet}
          chosen={lines.facets.project ?? []}
          values={s?.facets.project ?? []}
          onToggle={(v, on) => lines.toggle('project', v, on)}
          onClear={() => lines.setFacets((f) => ({ ...f, project: undefined }))}
        />
      )}
      {(programs.some((p) => p.value) || !!lines.facets.program?.length) && (
        <FacetButton
          facet={programFacet}
          chosen={lines.facets.program ?? []}
          values={programs}
          onToggle={(v, on) => lines.toggle('program', v, on)}
          onClear={() => lines.setFacets((f) => ({ ...f, program: undefined }))}
        />
      )}
    </>
  )
}

/** One row per printed line: when, its level, the request it was printed for, and the line. A click opens that request. */
function LinesTable({ lines, project, title, openLine, onOpen }: { lines: Lines; project?: string; title: (id: string) => string; openLine: string | null; onOpen: (l: LogLine) => void }) {
  const { t } = useTranslation()
  const levelLabels = makeLevelLabels(t)
  const projectName = project ? title(project) : null
  return (
    <div className="scroll-thin min-h-0 flex-1 overflow-auto">
      <table className="w-full table-fixed border-collapse text-left text-sm">
        <thead className="sticky top-0 z-10 bg-background">
          <tr className="border-b text-xs text-muted-foreground">
            <th className="w-[132px] py-2 pr-2 pl-4 font-medium md:pl-8">{t('observe.timeUtc')}</th>
            <th className="w-[92px] px-2 py-2 font-medium">{t('observe.level')}</th>
            {!project && <th className="hidden w-[150px] px-2 py-2 font-medium sm:table-cell">{t('projects.project')}</th>}
            <th className="hidden w-[30%] px-2 py-2 font-medium md:table-cell">{t('observe.request')}</th>
            <th className="px-2 py-2 pr-4 font-medium md:pr-8">{t('observe.message')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.pending && lines.rows.length === 0 && <RowsSkeleton showProject={!project} />}
          {lines.rows.map((l) => (
            <tr
              key={l.id}
              onClick={() => onOpen(l)}
              aria-selected={openLine === l.id}
              title={l.request ? undefined : l.program ? t('observe.programOutput', { program: l.program }) : t('observe.backgroundLog')}
              className={cn(
                'border-b border-border/50 transition-colors',
                l.request ? 'cursor-pointer hover:bg-muted/50' : 'cursor-default',
                l.level === 'error' && 'bg-error-soft',
                l.level === 'warning' && 'bg-warning-soft',
                openLine === l.id && 'bg-muted shadow-[inset_2px_0_0_var(--signal-mark)] hover:bg-muted',
                lines.fresh.has(l.id) && 'row-enter',
              )}
            >
              <td className="tnum py-2 pr-2 pl-4 align-top font-mono text-xs whitespace-nowrap text-muted-foreground md:pl-8">{clockMs(l.time)}</td>
              <td className="px-2 py-2 align-top">
                <span className={cn('flex items-center gap-2 text-xs', l.level === 'error' ? 'text-error' : l.level === 'warning' ? 'text-warning' : 'text-muted-foreground')}>
                  <Dot className={LEVEL_MARK[l.level]} />
                  {levelLabels[l.level]}
                </span>
              </td>
              {!project && (
                <td className="hidden px-2 py-2 align-top sm:table-cell">
                  <span className="flex min-w-0 items-center gap-2">
                    <ProjectLogo name={l.project} className="size-5" />
                    <span className="truncate font-medium">{title(l.project)}</span>
                  </span>
                </td>
              )}
              <td className="hidden max-w-0 px-2 py-2 align-top md:table-cell">
                {l.source ? (
                  <span className="flex min-w-0 items-baseline gap-2" title={`${l.source.method} ${l.source.path} → ${l.source.status}`}>
                    <span className="w-8 shrink-0 font-mono text-2xs font-medium text-muted-foreground">{l.source.method}</span>
                    <span className="truncate font-mono text-xs">{l.source.path}</span>
                  </span>
                ) : l.request ? (
                  <span className="font-mono text-xs text-subtle">{l.request.slice(0, 12)}</span>
                ) : l.program ? (
                  <span className="block truncate font-mono text-xs text-muted-foreground">{l.program}</span>
                ) : (
                  <span className="text-xs text-subtle">{t('observe.noRequest')}</span>
                )}
              </td>
              <td className={cn('max-w-0 px-2 py-2 pr-4 font-mono text-xs md:pr-8', l.level === 'error' ? 'text-error' : 'text-foreground')}>
                <span className="block truncate" title={l.line.length > 300 ? `${l.line.slice(0, 300)}…` : l.line}>
                  {l.line}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {lines.rows.length === 0 && !lines.pending && !lines.fetching && (
        <div className="px-4 py-20 text-center">
          {lines.filtered ? (
            <>
              <p className="text-sm font-medium">{t('observe.noMatchingLines')}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t('observe.broadenLogFilters')}</p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium">{projectName ? t('observe.noProjectOutput', { project: projectName }) : t('observe.noOutput')}</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                {t(onServer ? 'observe.appLogHint' : 'observe.functionLogHint')}
              </p>
            </>
          )}
        </div>
      )}
      {lines.rows.length > 0 && (
        <div className="flex justify-center p-3">
          {lines.exhausted ? (
            <p className="text-xs text-subtle">{t('observe.noOlderLines')}</p>
          ) : (
            <Button size="sm" variant="outline" onClick={lines.loadOlder} disabled={lines.loadingOlder}>
              {lines.loadingOlder ? t('observe.loadingBusy') : t('common.more')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/* ── filters ─────────────────────────────────────────────────── */

/** One thing to filter by: a button that says what's chosen, and its values with their counts. */
/**
 * The filter buttons, in one row whatever the width: what doesn't fit scrolls sideways
 * (a swipe, a trackpad, or the arrows), and the edge it hides behind fades out.
 */
function FilterRow({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ left: false, right: false })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const on = () => {
      const left = el.scrollLeft > 1
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setMore((m) => (m.left === left && m.right === right ? m : { left, right }))
    }
    on()
    el.addEventListener('scroll', on, { passive: true })
    const ro = new ResizeObserver(on)
    ro.observe(el)
    for (const c of el.children) ro.observe(c)
    const mo = new MutationObserver(() => {
      for (const c of el.children) ro.observe(c)
      on()
    })
    mo.observe(el, { childList: true })
    return () => {
      el.removeEventListener('scroll', on)
      ro.disconnect()
      mo.disconnect()
    }
  }, [])
  const by = (dir: 1 | -1) => ref.current?.scrollBy({ left: dir * ref.current.clientWidth * 0.6, behavior: 'smooth' })
  const fade = `linear-gradient(to right, ${more.left ? 'transparent 1rem, black 4.5rem' : 'black 0'}, ${more.right ? 'black calc(100% - 4.5rem), transparent calc(100% - 1rem)' : 'black 100%'})`
  return (
    <div className="relative -mx-4 mt-3 md:-mx-8">
      <div ref={ref} role="group" aria-label={t('observe.filters')} className="no-scrollbar flex items-center gap-1.5 overflow-x-auto px-4 md:px-8" style={{ maskImage: fade, WebkitMaskImage: fade }}>
        {children}
      </div>
      {more.left && (
        <button type="button" onClick={() => by(-1)} aria-label={t('observe.earlierFilters')} className="absolute top-1/2 left-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-card hover:text-foreground md:left-4">
          <ChevronLeft className="size-4" />
        </button>
      )}
      {more.right && (
        <button type="button" onClick={() => by(1)} aria-label={t('observe.moreFilters')} className="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-card hover:text-foreground md:right-4">
          <ChevronRight className="size-4" />
        </button>
      )}
    </div>
  )
}

function FacetButton({
  facet,
  chosen,
  values,
  onToggle,
  onClear,
}: {
  facet: Facet
  chosen: string[]
  values: { value: string; count: number }[]
  onToggle: (v: string, on: boolean) => void
  onClear: () => void
}) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  const [find, setFind] = useState('')
  const Icon = facet.icon
  const text = (v: string) => facet.text?.(v) ?? v
  // What's chosen stays listed even when this range has none of it.
  const all = [...values, ...chosen.filter((c) => !values.some((v) => v.value === c)).map((value) => ({ value, count: 0 }))]
  const needle = find.trim().toLowerCase()
  // A value is found by what it says or by itself (a project by either name, a region by its code).
  const list = needle ? all.filter((v) => text(v.value).toLowerCase().includes(needle) || v.value.toLowerCase().includes(needle)) : all
  const on = chosen.length > 0
  return (
    <Popover onOpenChange={(o) => !o && setFind('')}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className={cn('max-w-72 font-normal', on && 'border-signal-line bg-signal-soft text-signal-ink hover:bg-signal-soft aria-expanded:bg-signal-soft')}>
          <Icon className={cn(!on && 'text-muted-foreground')} />
          <span className="truncate">
            {facet.title}
            {chosen.length === 1 && <span className="font-medium">: {text(chosen[0])}</span>}
          </span>
          {chosen.length > 1 && <span className="tnum flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-2xs font-semibold text-primary-foreground">{chosen.length}</span>}
          <ChevronDown className={cn(!on && 'text-muted-foreground')} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        {all.length > 8 && (
          <div className="border-b p-2">
            <InputGroup>
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('observe.findFacet', { facet: facet.title.toLowerCase() })} aria-label={t('observe.findFacet', { facet: facet.title.toLowerCase() })} />
            </InputGroup>
          </div>
        )}
        <div className="scroll-thin max-h-72 overflow-y-auto p-1.5">
          {list.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">{all.length ? t('observe.nothingMatches') : t('observe.nothingInRange')}</p>}
          {list.map(({ value, count }) => (
            <label key={value} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
              <Checkbox checked={chosen.includes(value)} onCheckedChange={(c) => onToggle(value, c === true)} />
              <span className="min-w-0 flex-1 truncate">{facet.label ? facet.label(value) : text(value)}</span>
              <span className="tnum text-xs text-muted-foreground">{compact(count)}</span>
            </label>
          ))}
        </div>
        {on && (
          <div className="border-t p-1.5">
            <button type="button" onClick={onClear} className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground">
              {t('observe.clear')}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/* ── one request ─────────────────────────────────────────────── */

function copy(text: string) {
  navigator.clipboard?.writeText(text).catch(() => {
    // The page isn't focused, or the browser said no: nothing to do about it here.
  })
}

const startedAt = (r: LogRow) => r.time - r.totalMs

/**
 * The row with its whole log. Its lines and calls show at once; the request's
 * own read replaces them when it has as many or more: long lines whole, the
 * rest of a long log, or what arrived after the row was read. Asked again while
 * the request is seconds old, since more may still land.
 */
function useWholeRequest(row: LogRow): LogRow {
  const young = Date.now() - row.time < 2 * TAIL_WINDOW_MS
  const { data: log } = useQuery({ ...q.requestLog(row), refetchInterval: young ? 3_000 : false })
  const whole = log?.id === row.id ? log : undefined
  return {
    ...row,
    appLines: whole && whole.appLines.length >= row.appLines.length ? whole.appLines : row.appLines,
    outgoing: whole && whole.outgoing.length >= row.outgoing.length ? whole.outgoing : row.outgoing,
    linesDropped: (row.linesDropped ?? 0) + (whole?.lateLinesDropped ?? 0),
    callsDropped: (row.callsDropped ?? 0) + (whole?.lateCallsDropped ?? 0),
  }
}

const outputText = (r: LogRow) => r.appLines.map((l) => `${clockMs(startedAt(r) + l.at)} ${l.stream === 'stderr' ? 'ERR' : 'OUT'} ${l.line}`).join('\n')

/** What the request was, above its details: method, path and status, and the ways to move on. */
function RequestHeader({ row, onPrev, onNext, onClose }: { row: LogRow; onPrev?: () => void; onNext?: () => void; onClose: () => void }) {
  const { t } = useTranslation()
  const r = useWholeRequest(row)
  const tone = r.status >= 500 || r.status === 0 ? 'error' : r.status >= 400 ? 'warning' : 'success'
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-4 py-2.5">
      <Tag className="font-mono">{r.method}</Tag>
      <span className="min-w-0 flex-1 truncate font-mono text-sm" title={r.path}>
        {r.path}
      </span>
      <Tag tone={tone} className="tnum font-mono">
        {r.status || t('observe.noAnswer')}
      </Tag>
      <div className="flex shrink-0 items-center">
        <Button variant="ghost" size="icon-sm" onClick={onPrev} disabled={!onPrev} aria-label={t('observe.newerRequest')} title={t('observe.newerRequestShortcut')}>
          <ChevronUp />
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onNext} disabled={!onNext} aria-label={t('observe.olderRequest')} title={t('observe.olderRequestShortcut')}>
          <ChevronDown />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t('observe.copy')} title={t('observe.copy')}>
              <Copy />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onSelect={() => copy(r.id)}>{t('observe.requestId')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(`https://${r.host}${r.path}${r.query}`)}>URL</DropdownMenuItem>
            <DropdownMenuItem disabled={!r.appLines.length} onSelect={() => copy(outputText(r))}>
              {t('nav.logs')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copy(JSON.stringify(r, null, 2))}>{t('observe.copyAsJson')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label={t('observe.closeDetails')} title={t('observe.closeShortcut')}>
          <X />
        </Button>
      </div>
    </div>
  )
}

/** Whether long objects in the output are laid out a line per entry. Remembered per browser. */
function useFormatted() {
  const [on, setOn] = useState(true)
  useEffect(() => {
    try {
      setOn(localStorage.getItem('forkrail-log-format') !== 'off')
    } catch {
      // No storage: formatted, the default.
    }
  }, [])
  const set = (next: boolean) => {
    setOn(next)
    try {
      localStorage.setItem('forkrail-log-format', next ? 'on' : 'off')
    } catch {
      // The choice lasts as long as the page.
    }
  }
  return [on, set] as const
}

/**
 * What the app printed for the request, docked under the list: wide, where
 * long lines have room, and beside the request's details instead of above
 * them. It's a console, on the console's own surface and in its colours, so
 * it never reads as more rows of the list above. It takes only the height
 * its lines need, up to half the list.
 */
function OutputDock({ row, inline }: { row: LogRow; inline?: boolean }) {
  const { t } = useTranslation()
  const r = useWholeRequest(row)
  const [shut, setShut] = useState(false)
  const [tall, setTall] = useState(false)
  const [formatted, setFormatted] = useFormatted()
  const missing = notKept(r.linesDropped ?? 0, r.callsDropped ?? 0, t)
  const started = startedAt(r)
  return (
    <section className={cn('flex min-h-0 shrink-0 flex-col border-console-line bg-console', inline ? 'border-b' : cn('border-t', tall ? 'max-h-[80%]' : 'max-h-[48%]'))} aria-label={t('nav.logs')}>
      <div className="flex shrink-0 items-center gap-2 bg-console-bar py-1.5 pr-3 pl-4 md:pl-8">
        <SquareTerminal className="size-4 shrink-0 text-signal-mark" aria-hidden />
        <h2 className="title text-sm">{t('nav.logs')}</h2>
        <span className="tnum text-xs text-muted-foreground">{t('observe.lineCount', { count: r.appLines.length, shown: num(r.appLines.length) })}</span>
        {missing && <Tag tone="warning">{t('observe.notKept', { output: missing })}</Tag>}
        <span className="ml-auto flex items-center">
          {r.appLines.length > 0 && (
            <>
              <Button
                variant="ghost"
                size="xs"
                aria-pressed={formatted}
                onClick={() => setFormatted(!formatted)}
                title={formatted ? t('observe.expandedOutput') : t('observe.originalOutput')}
                className={formatted ? 'text-foreground' : 'text-muted-foreground'}
              >
                <Braces className={cn(formatted && 'text-signal-mark')} />
                {t('observe.format')}
              </Button>
              <CopyText text={outputText(r)} label={t('observe.copy')} />
            </>
          )}
          {!inline && (
            <>
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => (setTall((t) => !t), setShut(false))} aria-label={tall ? t('observe.smaller') : t('observe.larger')} title={tall ? t('observe.smaller') : t('observe.larger')}>
                {tall ? <Minimize2 /> : <Maximize2 />}
              </Button>
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => setShut((x) => !x)} aria-expanded={!shut} aria-label={shut ? t('observe.showLogs') : t('observe.hideLogs')} title={shut ? t('observe.showLogs') : t('observe.hideLogs')}>
                {shut ? <ChevronUp /> : <ChevronDown />}
              </Button>
            </>
          )}
        </span>
      </div>
      {!shut && (
        <div className={cn('scroll-thin min-h-0 py-1.5 font-mono text-xs leading-relaxed', !inline && 'overflow-y-auto')}>
          {r.appLines.map((l, i) => {
            const err = l.stream === 'stderr'
            return (
              <div key={i} className={cn('flex gap-4 py-1 pr-4 pl-4 md:pl-8', err ? 'bg-error-soft shadow-[inset_2px_0_0_var(--error)]' : 'hover:bg-foreground/5')}>
                <span className="tnum shrink-0 text-subtle select-none">{clockMs(started + l.at)}</span>
                <LogText text={l.line} format={formatted} plain={err} className={cn('min-w-0 flex-1 select-text', err && 'text-error')} />
              </div>
            )
          })}
          {r.appLines.length === 0 && (
            <p className="px-4 py-2 font-sans text-sm text-muted-foreground md:pl-8">{r.linesDropped ? t('observe.noLinesKept') : t('observe.noOutputForRequest')}</p>
          )}
          {missing && (
            <p className="mt-1.5 border-t border-console-line px-4 pt-2.5 pb-1 font-sans text-xs text-muted-foreground md:pl-8" role="note">
              <span className="font-medium text-warning">{t('observe.notKeptPeriod', { output: missing })}</span> {t('observe.outputLimits')}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

/**
 * The request from end to end, in the order it travelled, as stops strung on
 * one line: it started (what was asked), its route (who called, which router
 * received it, where the function ran), the function (what it took), and how
 * the response finished. Any fact copies with a click. The long parts (search
 * parameters, timing, calls out) open on request.
 */
function RequestFacts({ row, showProject }: { row: LogRow; showProject: boolean }) {
  const { t, i18n } = useTranslation()
  const startLabels = makeStartLabels(t)
  const servedLabels = makeServedLabels(t)
  const imageResults = makeImageResults(t)
  const middlewareLabels = makeMiddlewareLabels(t)
  const cacheHelp = makeCacheHelp(t)
  const cacheLabels = makeCacheLabels(t)
  const skewLabels = makeSkewLabels(t)
  const regionNames = makeRegionNames(t)
  const r = useWholeRequest(row)
  const ref = useQuery(q.projectNames()).data?.find((p) => p.name === r.project)
  // The project's limits are known for its production deployment; a preview may have its own.
  const limits = ref && ref.production === r.deployment && servedBy(r.outcome) !== 'overflow' ? ref : undefined
  const params = useMemo(() => [...new URLSearchParams(r.query.replace(/^\?/, ''))], [r.query])
  const span = Math.max(r.totalMs, ...r.outgoing.map((o) => o.at + o.ms))
  const callMs = r.outgoing.reduce((a, o) => a + o.ms, 0)
  const tone = r.status >= 500 || r.status === 0 ? 'error' : r.status >= 400 ? 'warning' : 'success'
  const started = startedAt(r)
  const start = r.startKnown === false ? null : startLabels[r.start]
  // What ran at the project's other address: how, and with how much, is that one's to know.
  const away = servedBy(r.outcome) === 'overflow'
  const mono = 'font-mono text-xs break-all'
  const image = imageOf(r, t)
  return (
    <div className="flex flex-col p-4">
      <Stop icon={<ArrowDownLeft />} title={t('observe.requestStarted')} meta={t('observe.requestStartTime', { day: day(started, i18n.language), time: clockMs(started) })} copy={new Date(started).toISOString()}>
        <Fact k={t('observe.requestId')} copy={r.id}>
          <span className={mono}>{r.id}</span>
        </Fact>
        <Fact k={t('observe.path')} copy={r.path}>
          <span className={mono}>{r.path}</span>
        </Fact>
        <Fact k={t('observe.host')} copy={r.host}>
          <span className={mono}>{r.host}</span>
        </Fact>
        {showProject && (
          <Fact k={t('projects.project')} copy={r.project}>
            <Link to="/projects/$project" params={{ project: r.project }} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-2 font-medium hover:underline">
              <ProjectLogo name={r.project} className="size-5" />
              <ProjectName id={r.project} />
            </Link>
          </Fact>
        )}
        <Fact k={t('observe.userAgent')} copy={r.agent}>
          <span className={mono}>{r.agent || '—'}</span>
        </Fact>
        {params.length > 0 && (
          <Fold title={t('observe.searchParams')} count={params.length} action={<CopyText text={r.query.replace(/^\?/, '')} label={t('observe.copyAll')} />}>
            {params.map(([k, v], i) => (
              <Fact key={i} k={k} copy={v} mono>
                <span className={mono}>{v || <span className="text-subtle">{t('observe.emptyValue')}</span>}</span>
              </Fact>
            ))}
          </Fold>
        )}
      </Stop>

      <Coupling />
      <Route r={r} start={start} />
      <Coupling />

      <Stop icon={image ? <ImageIcon /> : <SquareFunction />} title={servedBy(r.outcome) === 'function' ? say(t('observe.function'), t('observe.app')) : (servedLabels[servedBy(r.outcome)] ?? t('observe.router'))}>
        {servedBy(r.outcome) !== 'function' && (
          <Fact k={t('observe.servedBy')} copy={r.outcome}>
            {servedLabels[servedBy(r.outcome)]} <span className="ml-1 font-mono text-xs text-muted-foreground">{r.outcome}</span>
          </Fact>
        )}
        {image && (
          <>
            <Fact k={t('observe.result')} copy={imageResults[r.outcome]}>
              {imageResults[r.outcome] ?? r.outcome}
            </Fact>
            <Fact k={t('observe.source')} copy={image.url}>
              <span className={mono}>{image.url || '—'}</span>
            </Fact>
            {image.width && (
              <Fact k={t('observe.width')} copy={image.width}>
                <span className="tnum">{image.width} px</span>
              </Fact>
            )}
            {image.quality && (
              <Fact k={t('observe.quality')} copy={image.quality}>
                <span className="tnum">{image.quality}</span>
              </Fact>
            )}
          </>
        )}
        {r.middleware && (
          <Fact k={t('observe.middleware')} copy={r.middleware}>
            <span className={cn(middlewareFailed(r.middleware) && 'text-error')}>{middlewareLabels[r.middleware] ?? r.middleware}</span>
            {r.middlewareMs != null && <span className="tnum ml-2 text-xs text-muted-foreground">{ms(r.middlewareMs)}</span>}
          </Fact>
        )}
        {r.cache && (
          <Fact k={t('nav.cache')} copy={r.cache}>
            <span className="inline-flex items-center gap-2" title={cacheHelp[r.cache]}>
              <Tag tone={cacheTone(r.cache)} className="font-mono text-2xs">
                {cacheShort(r.cache)}
              </Tag>
              <span className="text-xs text-muted-foreground">{cacheLabels[r.cache] ?? ''}</span>
            </span>
          </Fact>
        )}
        {r.skew && (
          <Fact k={t('observe.skewProtection')} copy={r.skew}>
            {skewLabels[r.skew] ?? r.skew}
          </Fact>
        )}
        {r.rule && (
          <Fact k={t('observe.rule')} copy={r.rule}>
            <span className={mono}>{r.rule}</span>
          </Fact>
        )}
        {r.schedule && <ScheduleFacts r={r} />}
        <Fact k={t('observe.route')} copy={r.route}>
          <span className={mono}>{r.route || '—'}</span>
        </Fact>
        <Fact k={t('observe.deployment')} copy={r.deployment}>
          <Link to="/projects/$project/deployments/$id" params={{ project: r.project, id: r.deployment }} onClick={(e) => e.stopPropagation()} className="font-mono text-xs hover:underline">
            {r.deployment}
          </Link>
          <span className="ml-2 text-xs text-muted-foreground">{r.environment === 'production' ? t('observe.production') : t('observe.preview')}</span>
        </Fact>
        {ref && !away && (
          <Fact k={t('observe.runtime')} copy={runtimeLabel(ref.runtime, ref.framework, t)}>
            <BuiltWith runtime={ref.runtime} framework={['node', 'python', 'static', 'go', 'rust'].includes(ref.framework) ? null : frameworkLabel(ref.framework)} />
          </Fact>
        )}
        {!away && (
          <Fact k={t('observe.start')} copy={start}>
            {start ?? '—'}
            {start && r.queueMs >= 1 && <span className="ml-2 text-xs text-muted-foreground">{t('observe.waitedDuration', { duration: ms(r.queueMs) })}</span>}
          </Fact>
        )}
        {!onServer && (
          <Fact k={t('observe.region')} copy={r.region}>
            {regionNames[r.region] ?? r.region} <span className="ml-1 font-mono text-xs text-muted-foreground">{r.region}</span>
          </Fact>
        )}
        {!away && (
          <Fact k={limits ? t('observe.durationMax') : t('observe.duration')} copy={ms(r.workerMs)} fill={limits ? r.workerMs / (limits.maxDurationS * 1000) : undefined}>
            <span className="tnum">
              {ms(r.workerMs)}
              {limits && <span className="text-muted-foreground"> / {limits.maxDurationS} s</span>}
            </span>
          </Fact>
        )}
        {(r.memMb != null || limits) && (
          <Fact k={limits ? t('observe.memoryMax') : t('observe.memory')} copy={r.memMb != null ? `${r.memMb} MB` : null} fill={limits && r.memMb != null ? r.memMb / limits.memoryMb : undefined}>
            <span className="tnum">
              {r.memMb != null ? `${r.memMb} MB` : '—'}
              {limits && <span className="text-muted-foreground"> / {limits.memoryMb} MB</span>}
            </span>
          </Fact>
        )}
        {r.cpuMs != null && (
          <Fact k="CPU" copy={`${r.cpuMs} ms`}>
            <span className="tnum">{r.cpuMs} ms</span>
          </Fact>
        )}
        {r.attempts > 1 && (
          <Fact k={t('observe.attempts')} copy={r.attempts}>
            {r.attempts}
          </Fact>
        )}
        <Fold title={t('observe.timing')} summary={t('observe.firstByteAtLower', { duration: ms(r.ttfbMs) })}>
          <div className="px-3.5 pt-1 pb-3">
            <Waterfall r={r} span={span} />
          </div>
        </Fold>
        {r.outgoing.length > 0 && (
          <Fold title={t('observe.externalApis')} count={r.outgoing.length} summary={t('observe.totalCallDuration', { duration: ms(callMs) })}>
            <ul className="flex flex-col">
              {r.outgoing.map((o, i) => (
                <Call key={i} o={o} />
              ))}
            </ul>
          </Fold>
        )}
      </Stop>

      <Coupling />
      <Outcome tone={tone} title={t('observe.responseFinished', { duration: ms(r.totalMs) })} meta={t('observe.responseSummary', { status: r.status || t('observe.noAnswer').toLowerCase(), bytes: bytes(r.bytesOut) })} copy={String(r.status || '')} />
    </div>
  )
}

/**
 * Copies on a click, or Enter, and says so for a moment. A click that ends a
 * text selection copies nothing: someone was taking part of the value.
 */
function useCopy(value: string | null) {
  const { t } = useTranslation()
  const [done, setDone] = useState(false)
  const go = () => {
    if (!value || window.getSelection()?.toString()) return
    copy(value)
    setDone(true)
    setTimeout(() => setDone(false), 1400)
  }
  const props = value
    ? {
        role: 'button',
        tabIndex: 0,
        title: t('observe.clickToCopy'),
        onClick: go,
        onKeyDown: (e: React.KeyboardEvent) => {
          if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) (e.preventDefault(), go())
        },
      }
    : {}
  return { done, props, can: !!value }
}

/** What a copied row says, over the row itself, so nothing moves. */
function Copied({ className }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <span role="status" className={cn('absolute inset-0 z-10 flex items-center gap-1.5 bg-muted px-3.5 font-sans text-sm font-medium text-success', className)}>
      <Check className="size-3.5" />
      {t('observe.copiedToClipboard')}
    </span>
  )
}

/** The short length of line between two stops. It runs under the stops' marks, so they read as strung on it. */
function Coupling() {
  return <span aria-hidden className="ml-[25px] h-3.5 w-0.5 shrink-0 bg-input" />
}

/** The small text at the right of a stop's title: when, or how it went. It copies too. */
function Meta({ text, copy: value }: { text: string; copy?: string }) {
  const { t } = useTranslation()
  const { done, props, can } = useCopy(value || null)
  return (
    <span
      {...props}
      className={cn(
        'tnum -mr-1.5 ml-auto min-w-0 truncate rounded-md px-1.5 py-0.5 font-mono text-xs text-muted-foreground outline-none',
        can && 'cursor-copy transition-colors hover:bg-muted hover:text-foreground focus-visible:bg-muted',
        done && 'font-sans font-medium text-success hover:text-success',
      )}
    >
      {done ? t('observe.copied') : text}
    </span>
  )
}

/** A stop on the request's line: its mark, what happened there and when, and its facts as rows. */
function Stop({ icon, title, meta, copy: text, children }: { icon: ReactNode; title: string; meta?: string; copy?: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl bg-background/70 shadow-card">
      <header className="flex items-center gap-2.5 border-b py-2.5 pr-3.5 pl-3.5">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-signal-soft text-signal-ink [&>svg]:size-3.5">{icon}</span>
        <h3 className="title shrink-0 text-sm">{title}</h3>
        {meta && <Meta text={meta} copy={text} />}
      </header>
      <div className="flex flex-col *:border-b *:last:border-b-0">{children}</div>
    </section>
  )
}

const TONE = {
  success: { card: 'bg-success-soft shadow-[0_0_0_1px_color-mix(in_oklch,var(--success)_28%,transparent)]', lamp: 'bg-success shadow-[0_0_0_4px_var(--success-soft)]' },
  warning: { card: 'bg-warning-soft shadow-[0_0_0_1px_color-mix(in_oklch,var(--warning)_32%,transparent)]', lamp: 'bg-warning shadow-[0_0_0_4px_var(--warning-soft)]' },
  error: { card: 'bg-error-soft shadow-[0_0_0_1px_color-mix(in_oklch,var(--error)_30%,transparent)]', lamp: 'bg-error shadow-[0_0_0_4px_var(--error-soft)]' },
}

/** The last stop: the lamp, lit in the colour of how the request ended. */
function Outcome({ tone, title, meta, copy: text }: { tone: keyof typeof TONE; title: string; meta: string; copy?: string }) {
  return (
    <section className={cn('flex items-center gap-2.5 rounded-2xl py-3 pr-3.5 pl-3.5', TONE[tone].card)}>
      <span className="flex size-6 shrink-0 items-center justify-center">
        <span className={cn('size-2.5 rounded-full', TONE[tone].lamp)} />
      </span>
      <h3 className="title min-w-0 flex-1 truncate text-sm">{title}</h3>
      <Meta text={meta} copy={text} />
    </section>
  )
}

/** The router and the function a request went through, by where they are; on a server of one's own both are on it. */
function useRouteWords(r: LogRow): { router: string; routerNote: string; place?: string; note?: string; meta?: string } {
  const { t } = useTranslation()
  const regionNames = makeRegionNames(t)
  if (onServer) {
    // One that the server had no time for may have run at the project's other address (Settings → Resources).
    const served = servedBy(r.outcome)
    return { router: t('observe.router'), routerNote: t('observe.thisServer'), ...(served === 'overflow' ? { place: t('observe.theApp'), note: t('observe.itsOtherAddress') } : served === 'function' && r.region ? { place: t('observe.theApp'), note: t('observe.thisServer') } : {}) }
  }
  return {
    router: regionNames[r.routerRegion] ?? r.routerRegion,
    routerNote: t('observe.routerRegion', { region: r.routerRegion }),
    ...(r.region ? { place: regionNames[r.region] ?? r.region, note: t('observe.functionRegion', { region: r.region }) } : {}),
    meta: r.routerRegion,
  }
}

/**
 * Where the request travelled: a line with three stations (who called, the
 * router that received it, where the function ran), then the caller in full.
 * The lamp on the line travels it once when the request is opened.
 */
function Route({ r, start }: { r: LogRow; start: string | null }) {
  const { t, i18n } = useTranslation()
  if (r.schedule) return <RunRoute r={r} start={start} />
  const known = !!r.country && r.country !== '-'
  const country = known ? countryLabel(r.country, i18n.language) : ''
  const city = r.city && r.city !== '-' && r.city !== 'Unknown' ? r.city : ''
  const place = [city, country].filter(Boolean).join(i18n.language === 'zh-CN' ? '，' : ', ')
  const { router, routerNote, place: ran, note: ranNote, meta } = useRouteWords(r)
  return (
    <Stop icon={<Waypoints />} title={meta ? t('observe.receivedInRegion', { region: router }) : t('observe.receivedByServer')} meta={meta} copy={meta}>
      <div className="relative px-2 pt-4 pb-3">
        <span aria-hidden className="route-lamp absolute top-[27px] left-[calc(100%/6)] size-1.5 rounded-full bg-signal-mark" />
        <ol className="grid grid-cols-3">
          <Station name={city.split(',')[0] || country || t('observe.unknownPlace')} note={city ? country : t('observe.caller')} copy={place || null} leg={r.entry === 'tester' ? t('observe.port8080') : 'HTTPS'}>
            {known ? <span className="text-sm leading-none">{flag(r.country)}</span> : <Globe className="size-3.5 text-muted-foreground" />}
          </Station>
          <Station name={router} note={routerNote} copy={meta ?? null} leg={start ?? undefined} lit>
            <Logo className="size-3.5" />
          </Station>
          <Station name={ran ?? say(t('observe.noFunction'), t('observe.appNotAsked'))} note={ranNote ?? t('observe.answeredByRouter')} copy={(meta && r.region) || null} last>
            <SquareFunction className="size-3.5 text-muted-foreground" />
          </Station>
        </ol>
      </div>
      {place && (
        <Fact k={t('observe.from')} copy={place}>
          <span aria-hidden>{flag(r.country)}</span> {place}
        </Fact>
      )}
      {r.asOrg && (
        <Fact k={t('observe.network')} copy={r.asOrg}>
          {r.asOrg}
        </Fact>
      )}
      {r.entry === 'tester' && <p className="px-3.5 py-2 text-xs text-muted-foreground">{t('observe.routerTestHint')}</p>}
    </Stop>
  )
}

/**
 * A schedule's run, which no visitor sent: the schedule calls the router that
 * took the run, which sends the request on as a visitor's would go.
 */
function RunRoute({ r, start }: { r: LogRow; start: string | null }) {
  const { t } = useTranslation()
  const { router, routerNote, place: ran, note: ranNote, meta } = useRouteWords(r)
  const manual = !!r.scheduleRun?.startsWith('manual-')
  return (
    <Stop icon={<Waypoints />} title={meta ? t('observe.runInRegion', { region: router }) : t('observe.runByServer')} meta={meta} copy={meta}>
      <div className="relative px-2 pt-4 pb-3">
        <span aria-hidden className="route-lamp absolute top-[27px] left-[calc(100%/6)] size-1.5 rounded-full bg-signal-mark" />
        <ol className="grid grid-cols-3">
          <Station name={manual ? t('observe.runNow') : t('observe.schedule')} note={manual ? t('observe.askedFor') : t('observe.onTime')} copy={r.schedule ?? null} leg={t('observe.schedule')}>
            <CalendarClock className="size-3.5 text-signal-mark" />
          </Station>
          <Station name={router} note={routerNote} copy={meta ?? null} leg={start ?? undefined} lit>
            <Logo className="size-3.5" />
          </Station>
          <Station name={ran ?? t('observe.didNotStart')} note={ranNote ?? t('observe.noRequestSent')} copy={(meta && r.region) || null} last>
            <SquareFunction className="size-3.5 text-muted-foreground" />
          </Station>
        </ol>
      </div>
      <p className="px-3.5 py-2 text-xs text-muted-foreground">
        {manual ? t('observe.manualScheduleHint') : t('observe.automaticScheduleHint')}
      </p>
    </Stop>
  )
}

/** A run's schedule (named as the project's config names it), its run id, and how late it was taken. */
function ScheduleFacts({ r }: { r: LogRow }) {
  const { t } = useTranslation()
  const { data } = useQuery({ ...q.schedules(r.project), refetchInterval: false, retry: false })
  const item = data?.list.schedules.find((x) => x.key === r.schedule)
  const manual = !!r.scheduleRun?.startsWith('manual-')
  const why = r.outcome === 'schedule_expired' ? t('observe.tooLateToStart') : r.outcome === 'schedule_gone' ? t('observe.scheduleRemoved') : null
  return (
    <>
      <Fact k={t('observe.schedule')} copy={r.schedule}>
        <Link
          to="/projects/$project/schedules/$schedule"
          params={{ project: r.project, schedule: r.schedule! }}
          onClick={(e) => e.stopPropagation()}
          className={cn('hover:underline', (!item || item.kind === 'cron') && 'font-mono text-xs')}
        >
          {item?.label ?? r.schedule}
        </Link>
        <span className="ml-2 text-xs text-muted-foreground">{manual ? t('observe.runNow') : t('observe.scheduled')}</span>
      </Fact>
      {r.scheduleRun && (
        <Fact k={t('observe.run')} copy={r.scheduleRun}>
          <span className="font-mono text-xs break-all">{r.scheduleRun}</span>
        </Fact>
      )}
      {r.scheduleDelayMs != null && (
        <Fact k={t('observe.delay')} copy={ms(r.scheduleDelayMs)}>
          <span className="tnum">{ms(r.scheduleDelayMs)}</span>
          <span className="ml-1.5 text-xs text-muted-foreground">{t('observe.afterScheduledTime')}</span>
        </Fact>
      )}
      {why && (
        <Fact k={t('observe.didNotStart')} copy={r.outcome}>
          {why}
        </Fact>
      )}
    </>
  )
}

/** One station of the route: its mark on the line, its name, and what it is. `leg` names the stretch to the next one. */
function Station({ name, note, copy: text, leg, lit, last, children }: { name: string; note: string; copy: string | null; leg?: string; lit?: boolean; last?: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  const { done, props, can } = useCopy(text)
  return (
    <li {...props} className={cn('relative flex min-w-0 flex-col items-center rounded-xl px-1.5 pb-1 text-center outline-none', can && 'cursor-copy transition-colors hover:bg-muted/70 focus-visible:bg-muted/70')}>
      {!last && <span aria-hidden className="absolute top-[13px] left-1/2 h-0.5 w-full bg-signal-line" />}
      {leg && (
        <span aria-hidden className="absolute top-[14px] left-full z-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-card px-1.5 text-2xs whitespace-nowrap text-muted-foreground shadow-card">
          {leg}
        </span>
      )}
      <span className={cn('relative z-10 flex size-7 items-center justify-center rounded-full bg-card shadow-card', lit && 'bg-foreground text-background')}>{children}</span>
      <span className={cn('mt-2 w-full truncate text-xs font-medium', done && 'text-success')} title={name}>
        {done ? t('observe.copied') : name}
      </span>
      <span className="w-full truncate text-2xs text-muted-foreground" title={note}>
        {note}
      </span>
    </li>
  )
}

/**
 * One fact of a stop: its name and its value, and the whole row copies the
 * value. `fill` (0 to 1) draws how much of a limit was used, under the row.
 */
function Fact({ k, copy: text, mono, fill, children }: { k: string; copy?: string | number | null; mono?: boolean; fill?: number; children: ReactNode }) {
  const { done, props, can } = useCopy(text == null || text === '' ? null : String(text))
  const used = fill == null ? null : Math.max(0, Math.min(1, fill))
  return (
    <div {...props} className={cn('relative flex items-baseline justify-between gap-4 px-3.5 py-2 text-sm outline-none', can && 'cursor-copy transition-colors hover:bg-muted/70 focus-visible:bg-muted/70')}>
      <span className={cn('max-w-[45%] shrink-0 truncate text-muted-foreground', mono && 'font-mono text-xs')} title={mono ? k : undefined}>
        {k}
      </span>
      <span className="min-w-0 text-right">{children}</span>
      {used != null && (
        <span aria-hidden className="absolute inset-x-3.5 bottom-0 h-0.5 overflow-hidden rounded-full bg-muted">
          <span className={cn('block h-full rounded-full', used > 0.85 ? 'bg-warning' : 'bg-series')} style={{ width: `${Math.max(used * 100, used > 0 ? 1.5 : 0)}%` }} />
        </span>
      )}
      {done && <Copied />}
    </div>
  )
}

/** A call the function made while it ran. The row copies its address. */
function Call({ o }: { o: LogRow['outgoing'][number] }) {
  const { done, props } = useCopy(`https://${o.host}${o.path}`)
  return (
    <li {...props} className="relative min-w-0 cursor-copy border-b px-3.5 py-2 text-sm last:border-b-0 outline-none transition-colors hover:bg-muted/70 focus-visible:bg-muted/70">
      <div className="flex items-center gap-2">
        <span className="w-9 shrink-0 font-mono text-2xs font-medium text-muted-foreground">{o.method}</span>
        <span className="min-w-0 flex-1 truncate">{o.host}</span>
        <HttpStatus code={o.status} />
        <span className="tnum w-14 shrink-0 text-right text-xs text-muted-foreground">{ms(o.ms)}</span>
      </div>
      <p className="truncate pl-11 font-mono text-xs text-subtle" title={o.path}>
        {o.path}
      </p>
      {done && <Copied />}
    </li>
  )
}

/** A part of a stop that stays shut until asked for: its title, how much is inside, and a line of summary. */
function Fold({ title, count, summary, action, children }: { title: string; count?: number; summary?: string; action?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <div className="flex items-center gap-2 pr-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-1.5 py-2 pr-1.5 pl-3 text-left text-sm outline-none transition-colors hover:text-foreground focus-visible:underline"
        >
          <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
          <span className="font-medium">{title}</span>
          {count != null && <span className="tnum text-xs text-muted-foreground">{count}</span>}
          {summary && !open && <span className="tnum ml-auto truncate text-xs text-muted-foreground">{summary}</span>}
        </button>
        {open && action}
      </div>
      {open && <div className="border-t *:border-b *:last:border-b-0">{children}</div>}
    </div>
  )
}

function CopyText({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation()
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="ghost"
      size="xs"
      className="text-muted-foreground"
      onClick={() => {
        copy(text)
        setDone(true)
        setTimeout(() => setDone(false), 1200)
      }}
    >
      {done ? <Check className="text-success" /> : <Copy />}
      {done ? t('observe.copied') : label}
    </Button>
  )
}

function Waterfall({ r, span }: { r: LogRow; span: number }) {
  const { t } = useTranslation()
  const bar = (from: number, len: number) => ({ left: `${(from / span) * 100}%`, width: `${Math.max(0.8, (len / span) * 100)}%` })
  const items: { label: string; from: number; len: number; color: string }[] = [
    { label: r.startKnown === false ? t('observe.waiting') : r.start === 'cold' ? say(t('observe.coldStart'), t('observe.starting')) : r.start === 'thaw' ? say(t('observe.quickStart'), t('observe.waking')) : t('observe.queue'), from: 0, len: r.queueMs, color: 'var(--neutral)' },
    { label: say(t('observe.function'), t('observe.app')), from: r.queueMs, len: r.workerMs, color: 'var(--series)' },
    ...r.outgoing.map((o) => ({ label: o.host.replace(/^www\./, ''), from: o.at, len: o.ms, color: o.status >= 400 || o.status === 0 ? 'var(--error)' : 'var(--tint-teal)' })),
  ]
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((it, i) => (
        <div key={i} className="grid grid-cols-[112px_minmax(0,1fr)_56px] items-center gap-2 text-xs">
          <span className={cn('truncate', i > 1 ? 'pl-2 text-muted-foreground' : 'text-foreground')}>{it.label}</span>
          <div className="relative h-2 rounded-full bg-muted">
            <span className="absolute inset-y-0 rounded-full" style={{ ...bar(it.from, it.len), background: it.color }} />
          </div>
          <span className="tnum text-right text-muted-foreground">{ms(it.len)}</span>
        </div>
      ))}
      <p className="tnum mt-1 text-xs text-muted-foreground">{t('observe.firstByteAt', { duration: ms(r.ttfbMs) })}</p>
    </div>
  )
}
