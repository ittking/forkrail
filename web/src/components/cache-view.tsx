import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
/*
 * The routers' response cache, in two places. Observability → Cache shows what
 * it did with requests over time (the request log's `cache` column) and, for a
 * Next.js project, what the routers keep for a deployment: its pages, route
 * handlers' answers, data cache and `'use cache'` entries, each with its tags,
 * age and next revalidation. The project's Settings → Caches purges by tag, by
 * path or everything (the control function's `cache` action, as `forkrail
 * cache` does) and lists the latest purges.
 *
 * Anyone looks; purging is a member's (server/roles.ts), as the CLI's is.
 */

import type { TFunction } from 'i18next'
import { useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { keepPreviousData } from '@tanstack/react-query'
import { Eraser, Info, Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'

import { askCache, q } from '#/lib/api'
import type { Deployment, Range } from '#/lib/data/types'
import {
  CACHE_KINDS,
  CACHE_RESULTS,
  CACHE_RESULT_WORDS,
  MAX_DEADLINE_S,
  MAX_PURGE_TAGS,
  type CacheEntry,
  type CacheKind,
  type CachePurge,
  pathProblem,
  pathTag,
  servedShare,
  tagProblem,
  tagWords,
} from '#/lib/next'
import { ago, bytes, compact, dateTime, pct, useNow } from '#/lib/format'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Label } from '#/components/ui/label'
import { Legend, StackedColumns } from './charts'
import { LoadMore, Meter, Panel, PanelHeader, Segmented, Tag } from './common'
import { SettingCard } from './settings'
import { ChartSkeleton, PanelSkeleton } from './skeletons'


/** A tag or a path to purge, picked from what's kept (Observability → Cache) and carried in Settings → Caches' address. */
export type PurgePick = { mode: 'tag' | 'path'; value: string }

/** Settings → Caches: the purge form and the latest purges. `next`: production is a Next.js deployment. */
export function CacheSettings({ project, pick, next }: { project: string; pick: PurgePick | null; next: boolean }) {
  return (
    <>
      <PurgeCard project={project} pick={pick} next={next} />
      <Purges project={project} />
    </>
  )
}

/* ── what the cache did ──────────────────────────────────────── */

/** What the cache did over Observability's window, for a project or (without one) every project. */
export function CacheResults({ project, range }: { project?: string; range: Range }) {
  const { t } = useTranslation()
  const { data, isFetching } = useQuery({ ...q.cacheSplit(project, range), placeholderData: keepPreviousData })
  const series = CACHE_RESULTS.map((k) => ({ key: k, label: t(`routing.cacheLabel-${k}`), color: CACHE_RESULT_WORDS[k].color }))
  const split = data?.split
  const share = split ? servedShare(split.totals) : null
  const all = split ? CACHE_RESULTS.reduce((n, k) => n + split.totals[k], 0) : 0
  return (
    <Panel className={cn('min-w-0 transition-opacity', isFetching && 'opacity-80')}>
      <PanelHeader
        title={t('routing.cacheResultsTitle')}
        description={t('routing.cacheResultsHint')}
      />
      {!split ? (
        <div className="p-5">
          <ChartSkeleton height={200} />
        </div>
      ) : !split.recorded ? (
        <p className="flex items-start gap-2.5 px-5 py-6 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          {t('routing.cacheLogNotReady')}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 px-5 pt-4 sm:grid-cols-3 lg:grid-cols-6">
            <div className="col-span-2 sm:col-span-1 lg:col-span-2">
              <p className="text-xs font-medium text-muted-foreground">{t('routing.cacheServed')}</p>
              <p className="display mt-1.5 text-3xl leading-none">{share === null ? '—' : pct(share, 1)}</p>
              <p className="mt-1.5 text-xs text-muted-foreground">{t(onServer ? 'routing.cachedShareServer' : 'routing.cachedShareAws', { total: compact(all) })}</p>
            </div>
            {(['HIT', 'STALE', 'REVALIDATED', 'MISS'] as const).map((k) => (
              <div key={k} className="min-w-0" title={t(`routing.cacheTooltip-${k}`)}>
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <span className="size-2 rounded-[2px]" style={{ background: CACHE_RESULT_WORDS[k].color }} />
                  {t(`routing.cacheLabel-${k}`)}
                </p>
                <p className="tnum mt-1.5 text-xl leading-none font-medium">{compact(split.totals[k])}</p>
              </div>
            ))}
          </div>
          <div className="px-4 pt-4 pb-3">
            <StackedColumns points={split.series.map((s) => ({ t: s.t, values: CACHE_RESULTS.map((k) => s[k]) }))} series={series} bucketMs={split.bucketMs} height={200} />
            <Legend series={series} className="mt-3 px-1" />
          </div>
        </>
      )}
    </Panel>
  )
}

/* ── purging ─────────────────────────────────────────────────── */

type What = 'tag' | 'path' | 'everything'
type How = 'invalidate' | 'delete'
type Env = 'both' | 'production' | 'preview'

const split = (text: string) => [...new Set(text.split(/[,\n]/).map((t) => t.trim()).filter(Boolean))]

/** `brief`: in CDN → Caches, under its own Purge cache tab, with the shortest words. */
export function PurgeCard({ project, pick, next, brief }: { project: string; pick: PurgePick | null; next: boolean; brief?: boolean }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const role = useRole()
  const may = changesProjects(role)
  // A tag or path picked from what's kept starts the form.
  const [what, setWhat] = useState<What>(pick?.mode ?? 'tag')
  const [how, setHow] = useState<How>('invalidate')
  const [env, setEnv] = useState<Env>('both')
  const [text, setText] = useState(pick?.value ?? '')
  const [deadline, setDeadline] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)

  const items = what === 'everything' ? [] : split(text)
  const problems = items.map((i) => (what === 'path' ? pathProblem(i) : tagProblem(i))).filter((p): p is string => !!p)
  const tags = what === 'path' ? items.map(pathTag) : items
  const deadlineS = deadline === '' ? null : Number(deadline)
  const deadlineOk = deadlineS === null || (Number.isInteger(deadlineS) && deadlineS >= 1 && deadlineS <= MAX_DEADLINE_S)
  const ready = may && deadlineOk && (what === 'everything' || (items.length > 0 && items.length <= MAX_PURGE_TAGS && problems.length === 0))
  const target = env === 'both' ? undefined : env
  const where = t(env === 'both' ? 'routing.bothEnvironments' : env === 'production' ? 'routing.production' : 'routing.preview')
  const named = t(what === 'path' ? 'routing.purgePathList' : 'routing.purgeTagList', { count: items.length, items: new Intl.ListFormat(i18n.language).format(items) })
  const summary = what === 'everything'
    ? t('routing.purgeSummaryAll', { environment: where })
    : how === 'invalidate'
      ? t('routing.purgeSummaryInvalidate', { environment: where, items: named })
      : deadlineS
        ? t('routing.purgeSummaryDeleteStale', { environment: where, items: named, duration: cacheDuration(deadlineS, i18n.language) })
        : t('routing.purgeSummaryDelete', { environment: where, items: named })

  const run = async () => {
    setBusy(true)
    try {
      const r =
        what === 'everything'
          ? await askCache({ op: 'purge', project, target })
          : await askCache(how === 'invalidate' ? { op: 'invalidate', project, tags, target } : { op: 'delete', project, tags, target, ...(deadlineS ? { deadline_s: deadlineS } : {}) })
      client.setQueryData(q.cachePurges(project).queryKey, { ...r, now: Date.now() })
      void client.invalidateQueries({ queryKey: ['cache', project, 'store'] })
      toast.success(what === 'everything' ? t('routing.purgeAllSuccess') : how === 'invalidate' ? t('routing.purgeInvalidateSuccess') : t('routing.purgeDeleteSuccess'), { description: t(onServer ? 'routing.purgeServerSuccess' : 'routing.purgeRouterSuccess') })
      setConfirm(false)
      setText('')
    } catch (e) {
      toast.error(t('routing.purgeFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  const label = what === 'everything' ? t('routing.purgeAll') : how === 'invalidate' ? t('routing.invalidate') : t('routing.delete')
  return (
    <SettingCard
      title={t('routing.purgeCache')}
      description={brief ? t(next ? 'routing.purgeNextShortHint' : 'routing.purgeShortHint') : t(next ? 'routing.purgeNextDescription' : onServer ? 'routing.purgeServerDescription' : 'routing.purgeAwsDescription')}
      hint={may ? (ready ? summary : t(brief ? 'routing.purgeSoon' : onServer ? 'routing.purgeServerHint' : 'routing.purgeRouterHint')) : membersOnly(role, t('routing.purgePermission'), t)}
      action={
        <Button size="sm" variant={how === 'delete' && what !== 'everything' ? 'destructive' : 'default'} disabled={!ready} onClick={() => setConfirm(true)}>
          <Eraser />
          {label}
        </Button>
      }
    >
      <div className={cn('flex max-w-2xl flex-col', brief ? 'gap-3' : 'gap-4')}>
        <div className="flex flex-wrap gap-2">
          <Segmented className={brief ? 'h-8' : undefined} label={t('routing.whatToPurge')} value={what} onChange={setWhat} options={[{ value: 'tag', label: t('routing.byTag') }, { value: 'path', label: t('routing.byPath') }, { value: 'everything', label: t('routing.everything') }]} />
          <Segmented className={brief ? 'h-8' : undefined} label={t('routing.whichEnvironment')} value={env} onChange={setEnv} options={[{ value: 'both', label: t('routing.both') }, { value: 'production', label: t('routing.production') }, { value: 'preview', label: t('routing.preview') }]} />
        </div>
        {what !== 'everything' && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="purge-items">{what === 'tag' ? t('routing.tags') : t('routing.paths')}</Label>
            <Input
              id="purge-items"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={what === 'tag' ? 'products, product-123' : '/blog/hello, /collections/autumn'}
              spellCheck={false}
              autoComplete="off"
              className={cn('font-mono text-sm', brief && 'h-8')}
              aria-invalid={problems.length > 0 || items.length > MAX_PURGE_TAGS}
            />
            <p className={cn('text-xs', problems.length || items.length > MAX_PURGE_TAGS ? 'text-error' : 'text-muted-foreground')}>
              {(problems[0] ? purgeValidation(problems[0], t, i18n.language) : null) ??
                (items.length > MAX_PURGE_TAGS
                  ? t('routing.purgeItemsLimit', { count: MAX_PURGE_TAGS })
                  : what === 'tag'
                    ? t('routing.tagHint')
                    : t('routing.pathPurgeHint'))}
            </p>
          </div>
        )}
        {what !== 'everything' && (
          <div className="flex flex-col gap-2">
            <Segmented
              label={t('routing.how')}
              value={how}
              onChange={setHow}
              className={cn('self-start', brief && 'h-8')}
              options={[
                { value: 'invalidate', label: t('routing.invalidate') },
                { value: 'delete', label: t('routing.delete') },
              ]}
            />
            <p className="text-xs text-muted-foreground">
              {how === 'invalidate' ? t('routing.invalidateHint') : t(onServer ? 'routing.purgeDeleteServer' : 'routing.purgeDeleteAws')}
            </p>
            {how === 'delete' && (
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor="purge-deadline" className="text-xs font-normal text-muted-foreground">
                  {t('routing.serveStaleFirst')}
                </Label>
                <InputGroup className="w-40">
                  <InputGroupInput id="purge-deadline" inputMode="numeric" value={deadline} onChange={(e) => setDeadline(e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="0" aria-invalid={!deadlineOk} aria-describedby={!deadlineOk ? 'purge-deadline-hint' : undefined} />
                  <InputGroupAddon align="inline-end">{t('routing.seconds')}</InputGroupAddon>
                </InputGroup>
                {!deadlineOk && <p id="purge-deadline-hint" className="text-xs text-error">{t('routing.purgeDeadlineHint', { max: MAX_DEADLINE_S.toLocaleString(i18n.language) })}</p>}
              </div>
            )}
          </div>
        )}
      </div>
      <Dialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{what === 'everything' ? t('routing.purgeAllConfirm') : how === 'invalidate' ? t('routing.invalidateConfirm') : t('routing.deleteConfirm')}</DialogTitle>
            <DialogDescription>{summary}</DialogDescription>
          </DialogHeader>
          {what !== 'everything' && (
            <div className="flex flex-wrap gap-1.5">
              {items.map((i) => (
                <span key={i} className="inline-flex h-6 items-center rounded-md bg-muted px-2 font-mono text-xs">
                  {i}
                </span>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)} disabled={busy}>
              {t('routing.cancel')}
            </Button>
            <Button variant={how === 'delete' && what !== 'everything' ? 'destructive' : 'default'} onClick={run} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {label}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingCard>
  )
}

/** A purge in words, as `forkrail cache ls` says it. */
function purgeValidation(error: string, t: TFunction, language: string) {
  switch (error) {
    case 'A tag, please': return t('routing.purgeTagsValid')
    case 'A tag has no comma: commas separate tags': return t('routing.purgeTagComma')
    case 'A path starts with /': return t('routing.purgePathSlash')
    case 'A path alone: no query, no spaces or commas': return t('routing.purgePathOnly')
  }
  const max = /^A tag is at most (\d+) bytes$/.exec(error)
  return max ? t('routing.purgeTagLimit', { limit: max[1] }) : localizeError(error, language)
}

function cacheDuration(seconds: number, language: string) {
  for (const [divisor, unit] of [[86400, 'day'], [3600, 'hour'], [60, 'minute']] as const) {
    if (seconds >= divisor && seconds % divisor === 0) return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(seconds / divisor)
  }
  return new Intl.NumberFormat(language, { style: 'unit', unit: 'second' }).format(seconds)
}

function purgeWords(p: CachePurge, t: TFunction) {
  if (p.tags.includes('*')) return t(p.op === 'delete' ? 'routing.deletedEverything' : 'routing.invalidatedEverything')
  const paths = p.tags.every((tag) => tag.startsWith('_N_T_'))
  const kind = paths ? 'Path' : p.src_images ? 'Image' : 'Tag'
  return t(`routing.${p.op === 'delete' ? 'deleted' : 'invalidated'}Cache${kind}`, { count: p.tags.length })
}

export function Purges({ project, brief }: { project: string; brief?: boolean }) {
  const { t, i18n } = useTranslation()
  const { data, isPending, isError, error } = useQuery(q.cachePurges(project))
  const now = useNow(data?.now ?? Date.now(), 30_000)
  const [all, setAll] = useState(false)
  const list = [...(data?.purges ?? [])].reverse()
  const shown = all ? list : list.slice(0, 6)
  return (
    <SettingCard title={t('routing.latestPurges')} description={brief ? t('routing.recentPurgesHint') : t('routing.purgeHistoryHint')}>
      {isPending ? (
        <PanelSkeleton rows={4} className="max-w-2xl shadow-none ring-1 ring-border" />
      ) : isError ? (
        <p className="text-sm text-error">{localizeError((error as Error).message, i18n.language)}</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('routing.noPurges')}</p>
      ) : (
        <div className="max-w-2xl overflow-hidden rounded-xl border">
          <ul className="divide-y">
            {shown.map((p) => (
              <li key={`${p.at_ms}:${p.tags.join(',')}`} className="flex flex-col gap-1 px-4 py-2.5">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className={cn('font-medium', p.op === 'delete' && 'text-warning')}>{purgeWords(p, t)}</span>
                  {!p.tags.includes('*') &&
                    p.tags.map((t) => (
                      <span key={t} className="inline-flex h-5 items-center rounded-md bg-muted px-1.5 font-mono text-2xs">
                        {tagWords(t)}
                      </span>
                    ))}
                </span>
                <span className="text-xs text-muted-foreground" title={dateTime(p.at_ms, i18n.language)}>
                  {ago(p.at_ms, now, i18n.language)} · {p.target ? (p.target === 'production' ? t('routing.production') : t('routing.preview')) : t('routing.bothEnvironments')}
                  {p.deadline_s ? ' · ' + t('routing.purgeStaleFor', { duration: cacheDuration(p.deadline_s, i18n.language) }) : ''}
                  {p.by ? ` · ${p.by}` : ''}
                </span>
              </li>
            ))}
          </ul>
          {!all && <LoadMore className="border-t py-3" shown={shown.length} total={list.length} onMore={() => setAll(true)} />}
        </div>
      )}
    </SettingCard>
  )
}

/* ── what's kept (Next.js) ───────────────────────────────────── */

const PAGE = 50

/** When an entry is made again, in words. */
function nextWords(e: CacheEntry, now: number, t: TFunction, language: string): { text: string; tone?: 'warning' } {
  if (e.invalidated) return { text: t('routing.entryInvalidated'), tone: 'warning' }
  if (e.staleAt === null) return { text: t('routing.entryWhenRevalidated') }
  if (e.staleAt <= now) return { text: t('routing.entryStale'), tone: 'warning' }
  const seconds = Math.ceil((e.staleAt - now) / 1000)
  const unit = seconds >= 86400 ? 'day' : seconds >= 3600 ? 'hour' : seconds >= 60 ? 'minute' : 'second'
  const divisor = { day: 86400, hour: 3600, minute: 60, second: 1 }[unit]
  return { text: t('routing.entryStaleIn', { duration: new Intl.NumberFormat(language, { style: 'unit', unit }).format(Math.ceil(seconds / divisor)) }) }
}

/** What the routers keep for a Next.js project's production or newest preview (Observability → Cache); a tag or path opens Settings → Caches to purge it. */
export function CacheStore({ project }: { project: string }) {
  const { data: proj } = useQuery(q.project(project))
  const production = proj?.deployments.find((d) => d.current)
  const preview = proj?.deployments.find((d) => d.target === 'preview' && d.status === 'ready')
  if (production?.framework !== 'Next.js') return null
  return <Store project={project} production={production} preview={preview} />
}

function Store({ project, production, preview }: { project: string; production?: Deployment; preview?: Deployment }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const onPick = (mode: 'tag' | 'path', value: string) =>
    void navigate({ to: '/projects/$project/settings', params: { project }, search: { section: 'caches', [mode]: value } })
  const [env, setEnv] = useState<'production' | 'preview'>('production')
  const deployment = env === 'production' ? production : preview
  const { data, isPending, isError, error } = useQuery({ ...q.cacheStore(project, deployment?.id ?? '-', env), enabled: !!deployment })
  const now = useNow(data?.now ?? Date.now(), 15_000)
  const [kind, setKind] = useState<'all' | CacheKind>('all')
  const [text, setText] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const store = data?.store
  const wanted = text.trim().toLowerCase()
  const entries = useMemo(
    () => (store?.entries ?? []).filter((e) => (kind === 'all' || e.kind === kind) && (!wanted || e.key.toLowerCase().includes(wanted) || e.tags.some((t) => t.toLowerCase().includes(wanted)))),
    [store, kind, wanted],
  )
  const total = store ? CACHE_KINDS.reduce((n, k) => n + store.totals[k.value].entries, 0) : 0
  const size = store ? CACHE_KINDS.reduce((n, k) => n + store.totals[k.value].bytes, 0) : 0

  return (
    <Panel className="min-w-0">
      <PanelHeader
        title={t('routing.kept')}
        description={deployment ? <Trans i18nKey={env === 'production' ? 'routing.cacheStoreProduction' : 'routing.cacheStorePreview'} values={{ id: deployment.id }} components={{ id: <span className="font-mono" /> }} /> : t('routing.noReadyDeployment')}
        actions={<Segmented label={t('routing.whichDeployment')} value={env} onChange={(v) => { setEnv(v); setLimit(PAGE) }} options={[{ value: 'production', label: t('routing.production') }, { value: 'preview', label: t('routing.preview'), ...(preview ? {} : { title: t('routing.noReadyPreview') }) }]} />}
      />
      {!deployment ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">{env === 'preview' ? t('routing.noPreviewReady') : t('routing.noProductionReady')}</p>
      ) : isPending ? (
        <PanelSkeleton rows={6} className="shadow-none" />
      ) : isError ? (
        <p className="px-5 py-6 text-sm text-error">{localizeError((error as Error).message, i18n.language)}</p>
      ) : !store ? (
        <p className="flex items-start gap-2.5 px-5 py-6 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          {t(onServer ? 'routing.storeNotListedServer' : 'routing.storeNotListedAws')}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-b px-5 py-4 md:grid-cols-4">
            <div>
              <p className="text-xs font-medium text-muted-foreground">{t('routing.cacheEntries')}</p>
              <p className="display mt-1.5 text-2xl leading-none">{compact(total)}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('routing.cacheSizeTotal', { size: bytes(size) })}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">{t('routing.cachedAnswers')}</p>
              <p className="tnum mt-1.5 text-xl leading-none font-medium">{compact(store.totals.page.entries + store.totals.route.entries)}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('routing.thisDeploymentOnly')}</p>
            </div>
            <div>
              <p className="text-xs font-medium text-muted-foreground">'use cache'</p>
              <p className="tnum mt-1.5 text-xl leading-none font-medium">{compact(store.totals['use-cache'].entries)}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('routing.thisDeploymentOnly')}</p>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium text-muted-foreground">{t('routing.dataCache')}</p>
              <p className="tnum mt-1.5 text-xl leading-none font-medium">{bytes(store.totals.data.bytes)}</p>
              <Meter value={store.totals.data.bytes} max={store.dataLimitBytes} className="mt-2" />
              <p className="mt-1 text-xs text-muted-foreground">{t('routing.cacheLimitAcross', { limit: bytes(store.dataLimitBytes) })}</p>
            </div>
          </div>
          <div className="flex flex-col gap-3 px-5 pt-4 pb-3 lg:flex-row lg:items-center lg:justify-between">
            <InputGroup className="lg:max-w-72">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput value={text} onChange={(e) => { setText(e.target.value); setLimit(PAGE) }} placeholder={t('routing.findCacheEntry')} aria-label={t('routing.findCacheEntryLabel')} />
            </InputGroup>
            <div className="scroll-thin -mx-1 max-w-full overflow-x-auto px-1">
              <Segmented
                label={t('routing.whichCacheEntries')}
                value={kind}
                onChange={(v) => { setKind(v); setLimit(PAGE) }}
                className="w-max"
                options={[{ value: 'all' as const, label: t('routing.all'), count: total }, ...CACHE_KINDS.filter((k) => store.totals[k.value].entries).map((k) => ({ value: k.value, label: t(`routing.cacheKind-${k.value}`), count: store.totals[k.value].entries }))]}
              />
            </div>
          </div>
          {entries.length === 0 ? (
            <p className="border-t px-5 py-8 text-center text-sm text-muted-foreground">{t('routing.noCacheMatches')}</p>
          ) : (
            <ul className="border-t">
              {entries.slice(0, limit).map((e) => {
                const w = nextWords(e, now, t, i18n.language)
                return (
                  <li key={e.id} className="flex flex-col gap-1.5 border-b px-5 py-2.5 last:border-b-0 hover:bg-muted/40 md:flex-row md:items-center md:gap-4">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-mono text-[13px]" title={e.key}>
                          {e.key}
                        </span>
                        <Tag className="h-5 px-1.5 text-2xs">{t(`routing.cacheTag-${e.kind}`)}</Tag>
                        {e.fromBuild && <Tag className="h-5 px-1.5 text-2xs" title={t('routing.cacheBuildHint')}>{t('routing.cacheBuild')}</Tag>}
                      </span>
                      {(e.tags.length > 0 || e.path) && (
                        <span className="flex flex-wrap items-center gap-1.5">
                          {e.path && (
                            <button type="button" onClick={() => onPick('path', e.path!)} className="inline-flex h-5 items-center rounded-md border border-dashed px-1.5 text-2xs text-muted-foreground hover:border-foreground/30 hover:text-foreground" title={t('routing.purgePathHint')}>
                              {t('routing.purgeThisPath')}
                            </button>
                          )}
                          {e.tags.map((tag) => (
                            <button key={tag} type="button" onClick={() => onPick('tag', tag)} className="inline-flex h-5 items-center rounded-md bg-muted px-1.5 font-mono text-2xs text-foreground hover:bg-signal-soft hover:text-signal-ink" title={t('routing.purgeTagHint', { tag })}>
                              {tag}
                            </button>
                          ))}
                        </span>
                      )}
                    </div>
                    <span className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-0.5 text-xs md:justify-end">
                      <span className="text-muted-foreground" title={dateTime(e.storedAt, i18n.language)}>
                        {t('routing.entryMadeAgo', { time: ago(e.storedAt, now, i18n.language) })}
                      </span>
                      <span className={cn('md:w-56 md:text-right', w.tone === 'warning' ? 'text-warning' : 'text-foreground')}>{w.text}</span>
                      <span className="tnum text-muted-foreground md:w-16 md:text-right">{bytes(e.bytes)}</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          <LoadMore className="border-t py-3" shown={Math.min(limit, entries.length)} total={entries.length} onMore={() => setLimit((l) => l + PAGE)} />
          {total > store.entries.length && <p className="border-t px-5 py-2.5 text-xs text-muted-foreground">{t('routing.cacheEntriesCap', { shown: store.entries.length.toLocaleString(i18n.language), total: total.toLocaleString(i18n.language) })}</p>}
        </>
      )}
    </Panel>
  )
}
