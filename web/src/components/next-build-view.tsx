/*
 * A Next.js deployment's Resources, from its build's manifest (lib/next.ts
 * `NextBuild`): what Next built and how it runs here, its routes grouped the
 * way `next build` prints them, the middleware or proxy and the paths it runs
 * on, and the image settings. A deployment whose manifest can't be read shows
 * its record's outline instead (deployment-resources.tsx).
 */

import { type TFunction } from 'i18next'
import { Trans, useTranslation } from 'react-i18next'
import { useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, Search } from 'lucide-react'

import type { Deployment } from '#/lib/data/types'
import { ROUTE_KINDS, type NextServer, type NextBuild, type NextRoute, type NextRouteKind } from '#/lib/next'
import { buildWarnings, useBuildLog } from '#/lib/build'
import { bytes } from '#/lib/format'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'
import { Button } from '#/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Detail, Segmented, Tag } from './common'
import { FrameworkName } from './logos'

/** Routes a group shows before "Show more", and how many more each press adds. */
const GROUP_ROWS = 12
const MORE_ROWS = 50

export function deploymentSpan(seconds: number, t: TFunction) {
  if (seconds >= 86_400 && seconds % 86_400 === 0) return t('deploy.days', { count: seconds / 86_400 })
  if (seconds >= 3_600 && seconds % 3_600 === 0) return t('deploy.hours', { count: seconds / 3_600 })
  if (seconds >= 60 && seconds % 60 === 0) return t('deploy.minutes', { count: seconds / 60 })
  return `${seconds} s`
}

export const nextServerLabel = (server: NextServer, t: TFunction) => t('deploy.nextServer_' + server)

/** What the middleware is called: Next 16's Node.js one is a proxy (`proxy.ts`). */
export const middlewareName = (b: NextBuild, t: TFunction) => t(b.middleware?.runtime === 'nodejs' ? 'deploy.proxy' : 'deploy.middleware')

/** What a Next build holds, in a few words each: the Overview's summary links each to its section of Resources. */
export function nextContents(b: NextBuild, t: TFunction): { id: string; text: string }[] {
  const out = [{ id: 'routes', text: t('deploy.routeCount', { count: b.routes.length }) }]
  if (b.prerenderedPaths) out.push({ id: 'routes', text: t('deploy.prerenderedPaths', { count: b.prerenderedPaths }) })
  if (b.middleware) out.push({ id: 'middleware', text: middlewareName(b, t) })
  if (b.images && !b.images.unoptimized) out.push({ id: 'images', text: t('deploy.imageOptimization') })
  return out
}

/** The Next.js build's facts, under its framework's name on the Overview. */
export function NextBuildLine({ b }: { b: NextBuild }) {
  const { t } = useTranslation()
  return (
    <>
      <FrameworkName name={`Next.js ${b.version}`} markClassName="size-4" />
      <span className="block text-xs text-muted-foreground">{b.server ? nextServerLabel(b.server, t) : 'Next.js'}</span>
    </>
  )
}

/** The section about the build itself: which Next, which server, what's on, and what the build warned of. */
export function NextOverview({ d, b, section }: { d: Deployment; b: NextBuild; section: (props: { id: string; title: string; right?: ReactNode; children: ReactNode }) => ReactNode }) {
  const { t } = useTranslation()
  const log = useBuildLog(d.id, d.hasBuildLog !== false)
  const warnings = log.data ? buildWarnings(log.data.lines) : []
  const runtime = t(onServer ? 'deploy.appInSentence' : 'deploy.functionInSentence')
  const middleware = t(b.middleware?.runtime === 'nodejs' ? 'deploy.proxyInSentence' : 'deploy.middlewareInSentence')
  return section({
    id: 'next',
    title: 'Next.js',
    right: <span className="text-xs text-muted-foreground">{warnings.length ? <span className="text-warning">{t('deploy.buildWarningCount', { count: warnings.length })}</span> : t('deploy.shortBuildId', { id: b.buildId.slice(0, 10) })}</span>,
    children: (
      <>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 p-5 md:grid-cols-4">
          <Detail label={t('deploy.version')}>
            <FrameworkName name={`Next.js ${b.version}`} markClassName="size-4" />
            <span className="block font-mono text-xs text-muted-foreground">{t('deploy.buildId', { id: b.buildId })}</span>
          </Detail>
          <Detail label={t('deploy.runsOn')} className="col-span-2 md:col-span-1">
            {b.server ? nextServerLabel(b.server, t) : <span className="text-muted-foreground">{t('deploy.notRecorded')}</span>}
            <span className="block text-xs text-muted-foreground">{b.server ? t('deploy.nextServerAbout_' + b.server) : t('deploy.nextServerNotRecorded')}</span>
          </Detail>
          <Detail label={t('deploy.rendering')}>
            {b.cacheComponents ? t('deploy.cacheComponents') : t('deploy.perRoute')}
            <span className="block text-xs text-muted-foreground">
              {b.cacheComponents ? t('deploy.partialPrerenderingHint') : t('deploy.perRouteRenderingHint')}
            </span>
          </Detail>
          <Detail label={t('nav.cache')}>
            {b.ownCacheHandler ? t('deploy.ownCacheHandler') : t(onServer ? 'deploy.sharedAppCache' : 'deploy.sharedWorkerCache')}
            <span className="block text-xs text-muted-foreground">
              {b.ownCacheHandler ? t('deploy.ownCacheHandlerHint') : t(onServer ? 'deploy.routerCache' : 'deploy.regionalRouterCache')}
            </span>
          </Detail>
          <Detail label={t('deploy.staticFiles')}>
            <span className="tnum">
              {b.staticFiles.files.toLocaleString('en-US')} · {bytes(b.staticFiles.bytes)}
            </span>
            <span className="block text-xs text-muted-foreground">
              {b.staticFiles.throughFunction ? t('deploy.staticThroughRuntime', { count: b.staticFiles.throughFunction, runtime, middleware }) : t(onServer ? 'deploy.staticServerHint' : 'deploy.staticCloudHint')}
            </span>
          </Detail>
          <Detail label="next.config">
            <span className="tnum">
              {t('deploy.redirectCount', { count: b.redirects })} · {t('deploy.rewriteCount', { count: b.rewrites })} · {t('deploy.headerCount', { count: b.headers })}
            </span>
            <span className="block text-xs text-muted-foreground">{t('deploy.nextAppliesConfig')}</span>
          </Detail>
          {b.basePath && (
            <Detail label={t('deploy.basePath')}>
              <span className="font-mono text-xs">{b.basePath}</span>
            </Detail>
          )}
          {b.locales.length > 0 && <Detail label={t('deploy.locales')}>{b.locales.join(', ')}</Detail>}
        </dl>
        {warnings.length > 0 && (
          <div className="border-t px-5 py-4">
            <p className="text-xs font-medium text-muted-foreground">{t('deploy.buildWarningsHeading')}</p>
            <ul className="mt-2 flex flex-col gap-2">
              {warnings.map((w) => (
                <li key={w} className="flex items-start gap-2.5 rounded-xl bg-warning-soft px-3.5 py-2.5 text-sm">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                  <span className="min-w-0 break-words">{w}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    ),
  })
}

/* ── routes ──────────────────────────────────────────────────── */

/** When a route's pages are made again, in words. */
function freshWords(r: NextRoute, t: TFunction) {
  if (r.kind === 'dynamic') return t('deploy.eachRequest')
  if (r.kind === 'static' || r.revalidateS === undefined) return r.kind === 'handler' ? t('deploy.eachRequest') : t('deploy.never')
  if (r.revalidateS === null) return t('deploy.onDemand')
  return t('deploy.revalidateEvery', { interval: deploymentSpan(r.revalidateS, t) })
}

function matches(r: NextRoute, text: string) {
  return r.path.toLowerCase().includes(text) || r.examples.some((e) => e.toLowerCase().includes(text)) || r.tags.some((t) => t.toLowerCase().includes(text))
}

/**
 * The routes, grouped by how each is served (`next build`'s ○ ● ◐ ƒ λ), a
 * group's first dozen and more on asking. A search looks in the routes, the
 * paths made of them and their tags; a kind narrows the list to one group.
 */
export function NextRoutes({ d, b }: { d: Deployment; b: NextBuild }) {
  const { t, i18n } = useTranslation()
  const [text, setText] = useState('')
  const [kind, setKind] = useState<'all' | NextRouteKind>('all')
  const [shown, setShown] = useState<Partial<Record<NextRouteKind, number>>>({})
  const wanted = text.trim().toLowerCase()
  const found = useMemo(() => (wanted ? b.routes.filter((r) => matches(r, wanted)) : b.routes), [b.routes, wanted])
  const counts = new Map<NextRouteKind, number>()
  for (const r of found) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1)
  const groups = ROUTE_KINDS.filter((k) => (kind === 'all' || k.value === kind) && counts.get(k.value))
  return (
    <div>
      <div className="flex flex-col gap-3 px-5 pt-4 pb-3 lg:flex-row lg:items-center lg:justify-between">
        <InputGroup className="lg:max-w-72">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput value={text} onChange={(e) => setText(e.target.value)} placeholder={t('deploy.findRoutePlaceholder')} aria-label={t('deploy.findRoute')} />
        </InputGroup>
        <div className="scroll-thin -mx-1 max-w-full overflow-x-auto px-1">
          <Segmented
            label={t('deploy.whichRoutes')}
            value={kind}
            onChange={setKind}
            className="w-max"
            options={[
              { value: 'all' as const, label: t('projects.all'), count: found.length },
              ...ROUTE_KINDS.filter((k) => b.routes.some((r) => r.kind === k.value)).map((k) => ({ value: k.value, label: <span title={t('deploy.routeKindAbout_' + k.value)}>{t('deploy.routeKind_' + k.value)}</span>, count: counts.get(k.value) ?? 0 })),
            ]}
          />
        </div>
      </div>
      {groups.length === 0 ? (
        <p className="border-t px-5 py-8 text-center text-sm text-muted-foreground">{t('deploy.noMatchingRoute', { query: text.trim() })}</p>
      ) : (
        groups.map((k) => {
          const list = found.filter((r) => r.kind === k.value)
          const limit = kind === 'all' ? (shown[k.value] ?? GROUP_ROWS) : (shown[k.value] ?? MORE_ROWS)
          return (
            <section key={k.value} aria-label={t('deploy.routeKind_' + k.value)} className="border-t">
              <header className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 bg-muted/40 px-5 py-2">
                <span aria-hidden className="w-4 text-center font-mono text-sm text-signal-ink">
                  {k.mark}
                </span>
                <h3 className="text-sm font-medium">{t('deploy.routeKind_' + k.value)}</h3>
                <span className="tnum text-xs text-subtle">{list.length.toLocaleString(i18n.language)}</span>
                <span className="text-xs text-muted-foreground sm:ml-auto">{t('deploy.routeKindAbout_' + k.value)}</span>
              </header>
              <ul>
                {list.slice(0, limit).map((r) => (
                  <RouteRow key={r.path} r={r} d={d} />
                ))}
              </ul>
              {list.length > limit && (
                <div className="flex items-center gap-3 border-t px-5 py-2">
                  <Button variant="ghost" size="sm" onClick={() => setShown((s) => ({ ...s, [k.value]: limit + MORE_ROWS }))}>
                    {t('deploy.showMore', { count: Math.min(MORE_ROWS, list.length - limit) })}
                  </Button>
                  <span className="tnum text-xs text-muted-foreground">
                    {t('common.of', { shown: limit, total: list.length.toLocaleString(i18n.language) })}
                  </span>
                </div>
              )}
            </section>
          )
        })
      )}
    </div>
  )
}

function RouteRow({ r, d }: { r: NextRoute; d: Deployment }) {
  const { t } = useTranslation()
  const ownLimit = r.maxDurationS !== null
  const runs = r.kind !== 'static'
  return (
    <li className="flex flex-col gap-1 border-t px-5 py-2 first:border-t-0 hover:bg-muted/40 md:flex-row md:items-center md:gap-3">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-mono text-[13px] text-foreground" title={r.path}>
            {r.path}
          </span>
          {r.router === 'pages' && <Tag className="h-5 px-1.5 text-2xs" title={t('deploy.pagesRouter')}>{t('deploy.pagesBadge')}</Tag>}
          {r.runtime === 'edge' && <Tag className="h-5 px-1.5 text-2xs" title={t('deploy.edgeRuntimeHint')}>{t('deploy.edgeBadge')}</Tag>}
          {r.fallback && <Tag className="h-5 px-1.5 text-2xs" title={t('deploy.fallbackHint')}>{t('deploy.fallbackBadge')}</Tag>}
        </span>
        {(r.paths > 1 || r.examples.length > 0 || r.tags.length > 0) && (
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {r.paths > 1 && <span className="tnum">{t('deploy.prerenderedPaths', { count: r.paths })}</span>}
            {r.examples.length > 0 && (
              <span className="min-w-0 truncate font-mono text-subtle" title={r.examples.join('\n')}>
                {r.examples.slice(0, 3).join('  ')}
                {r.paths > 3 ? '  …' : ''}
              </span>
            )}
            {r.tags.map((tag) => (
              <span key={tag} className="inline-flex h-5 items-center rounded-md bg-muted px-1.5 font-mono text-2xs text-foreground" title={t('deploy.cacheTag')}>
                {tag}
              </span>
            ))}
          </span>
        )}
      </div>
      <span className="flex shrink-0 items-center gap-3 text-xs md:justify-end">
        <span className="w-28 text-muted-foreground md:text-right">{freshWords(r, t)}</span>
        <span
          className={cn('tnum w-16 md:text-right', ownLimit ? 'font-medium text-foreground' : 'text-subtle')}
          title={!runs ? t('deploy.servedAsBuilt') : ownLimit ? t('deploy.routeDurationLimit', { seconds: r.maxDurationS }) : t('deploy.deploymentDurationLimit', { seconds: d.maxDurationS })}
        >
          {runs ? `≤${r.maxDurationS ?? d.maxDurationS}s` : '—'}
        </span>
        {r.memoryMb !== null && <span className="tnum text-muted-foreground" title={t('deploy.routeMemoryHint')}>{r.memoryMb} MB</span>}
      </span>
    </li>
  )
}

/* ── middleware or proxy, images ─────────────────────────────── */

export function NextMiddleware({ b }: { b: NextBuild }) {
  const { t } = useTranslation()
  const m = b.middleware
  if (!m) return null
  const runtime = t(onServer ? 'deploy.appInSentence' : 'deploy.functionInSentence')
  const router = t(onServer ? 'deploy.routerInSentence' : 'deploy.routersInSentence')
  const everything = m.matchers.length === 0 || m.matchers.some((x) => x.source === null && /^\^?\/\.\*\$?$/.test(x.regexp))
  return (
    <div>
      <div className="flex flex-col gap-1 px-5 py-4 md:flex-row md:items-baseline md:justify-between md:gap-6">
        <p className="text-sm">
          <span className="font-mono text-[13px]">{m.runtime === 'nodejs' ? 'proxy.ts' : 'middleware.ts'}</span>
          <span className="text-muted-foreground"> · {m.runtime === 'nodejs' ? 'Node.js' : t('deploy.edgeOnNode')} · {t('deploy.middlewareRunsIn', { runtime })}</span>
        </p>
        <span className="text-xs text-muted-foreground">{everything ? t('deploy.everyPath') : t('deploy.matcherCount', { count: m.matchers.length })}</span>
      </div>
      {everything && (
        <p className="mx-5 mb-4 flex items-start gap-2.5 rounded-xl bg-warning-soft px-3.5 py-2.5 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>
            <Trans t={t} i18nKey="deploy.noMatchersWarning" count={b.staticFiles.throughFunction} values={{ runtime, router }} components={{ path: <code className="font-mono text-xs" /> }} />
          </span>
        </p>
      )}
      {!everything && (
        <ul className="border-t">
          {m.matchers.map((x, i) => (
            <li key={i} className="flex flex-col gap-0.5 border-t px-5 py-2 first:border-t-0 md:flex-row md:items-center md:gap-3">
              <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={x.regexp}>
                {x.source ?? x.regexp}
              </span>
              {x.conditions > 0 && <span className="text-xs text-muted-foreground">{t('deploy.matcherConditions', { count: x.conditions })}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const FORMAT = (mime: string) => ({ 'image/avif': 'AVIF', 'image/webp': 'WebP' })[mime] ?? mime

export function NextImagesView({ b }: { b: NextBuild }) {
  const { t } = useTranslation()
  const i = b.images
  if (!i) return null
  if (i.unoptimized) return <p className="px-5 py-4 text-sm text-muted-foreground">{t('deploy.imageOptimizationOff')}</p>
  const chip = (x: ReactNode, key: string | number) => (
    <span key={key} className="inline-flex h-6 items-center rounded-md bg-muted px-2 font-mono text-2xs text-foreground">
      {x}
    </span>
  )
  return (
    <dl className="grid gap-x-6 gap-y-5 p-5 md:grid-cols-2">
      <Detail label={t('deploy.optimizer')}>
        {i.loader === 'default' ? t('deploy.nextOwnOptimizer') : t('deploy.projectImageLoader', { loader: i.loader })}
        <span className="block text-xs text-muted-foreground">{i.loader === 'default' ? t(onServer ? 'deploy.imageApp' : 'deploy.imageFunction') : t('deploy.projectImageLoaderHint')}</span>
      </Detail>
      <Detail label={t('deploy.formats')}>
        {i.formats.length ? i.formats.map(FORMAT).join(', ') : t('deploy.originalImageFormats')}
        <span className="block text-xs text-muted-foreground">
          {i.minimumCacheTtlS !== null ? t('deploy.imageCacheTtl', { interval: deploymentSpan(i.minimumCacheTtlS, t) }) : ''}
          {i.qualities ? `${i.minimumCacheTtlS !== null ? ' · ' : ''}${t('deploy.imageQuality', { values: i.qualities.join(', ') })}` : ''}
        </span>
      </Detail>
      <Detail label={t('deploy.screenWidths')} className="md:col-span-2">
        <span className="flex flex-wrap gap-1.5">{i.deviceSizes.map((w) => chip(`${w}w`, w))}</span>
      </Detail>
      {i.imageSizes.length > 0 && (
        <Detail label={t('deploy.smallerImageWidths')} className="md:col-span-2">
          <span className="flex flex-wrap gap-1.5">{i.imageSizes.map((w) => chip(`${w}w`, w))}</span>
        </Detail>
      )}
      <Detail label={t('deploy.remoteImages')} className="md:col-span-2">
        {i.remote.length ? <span className="flex flex-wrap gap-1.5">{i.remote.map((r) => chip(r, r))}</span> : <span className="text-muted-foreground">{t('deploy.ownImagesOnly')}</span>}
        {i.allowSvg && <span className="mt-1 block text-xs text-warning">{t('deploy.allowSvg')}</span>}
      </Detail>
    </dl>
  )
}
