import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { createContext, use, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { Crosshair, EyeOff, X } from 'lucide-react'
import { toast } from 'sonner'

import { fetchDemoAddress, q } from '#/lib/api'
import { BLUR_KINDS, BLUR_STYLES, NAMES_COOKIE, VIEW_OFF, blurOpacity, saveView, watched, type BlurKind, type ViewMode } from '#/lib/view-mode'
import { cn } from '#/lib/utils'
import { BlurLayer, BlurStyles, previewOpacity, startPicking, usePicks, writePicks } from './blur'
import { ScreenshotButton } from './screenshot'
import { SettingCard } from './settings'
import { Switch } from './ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

/*
 * Demo and recording in the browser (lib/view-mode.ts). Demo values: the
 * server already swaps every real name before the page sees it (server/demo.ts);
 * what's here is the switch, the tag that says it's on, and a guard on links
 * out: the demo addresses lead nowhere real, or somewhere that isn't yours.
 * Blur: the page keeps its values and covers them (components/blur.tsx). Both
 * can be on: blur then covers the demo names and whatever was picked.
 */

const ViewContext = createContext<ViewMode>(VIEW_OFF)

/** This browser's mode, as the server read it from the cookie for this page load. */
export function useViewMode(): ViewMode {
  return use(ViewContext)
}

export function ViewModeProvider({ value, blurNames, children }: { value: ViewMode; blurNames?: { v: string; k: string }[] | null; children: ReactNode }) {
  return (
    <ViewContext value={value}>
      {value.blur && <BlurStyles view={value} />}
      {value.mode === 'demo' && (
        <>
          <LinkGuard />
          <AddressGuard />
        </>
      )}
      {value.blur && <BlurLayer view={value} names={blurNames ?? []} />}
      {children}
    </ViewContext>
  )
}

/** Demo values on or off, keeping the other choices. */
export function toggleDemo(v: ViewMode) {
  return switchView(v, { ...v, mode: v.mode === 'demo' ? 'off' : 'demo' })
}

/** Blur on or off, keeping the other choices. */
export function toggleBlur(v: ViewMode) {
  return switchView(v, { ...v, blur: !v.blur })
}

/** H and the tag's ×: everything off, remembering what was on; or that back on (demo values the first time). */
export function toggleWatched(v: ViewMode) {
  if (watched(v)) return switchView(v, { ...v, mode: 'off', blur: false, last: `${v.mode === 'demo' ? 'd' : ''}${v.blur ? 'b' : ''}` })
  return switchView(v, { ...v, mode: v.last.includes('d') ? 'demo' : 'off', blur: v.last.includes('b') })
}

/**
 * Saves the mode and opens the same page again in it. Turning demo values on or
 * off, the address has names in it (`/projects/<name>`), so it's swapped first:
 * kept as it was, the page would show a real name in the address bar, or look
 * for a project called by its demo name. It replaces the page in the history.
 */
export async function switchView(from: ViewMode, to: ViewMode) {
  if (from.mode === to.mode) return saveView(to)
  const here = location.pathname + location.search + location.hash
  let path = to.mode === 'demo' ? '/' : here
  try {
    path = (await fetchDemoAddress({ data: { path: here, to: to.mode === 'demo' ? 'demo' : 'real' } })).path
  } catch {
    // Unknown, the page's address isn't kept: with demo values on, it might hold a real name.
  }
  saveView(to, false)
  location.replace(path)
}

/**
 * The address bar while demo values are on: a page opened by a real name (a
 * bookmark, Back to before they were turned on, a typed address) still loads,
 * the server reads either, and its address is swapped for the demo one in place.
 */
function AddressGuard() {
  const router = useRouter()
  const href = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).href })
  const swapped = useRef(new Set<string>())
  useEffect(() => {
    if (swapped.current.has(href)) return
    let live = true
    fetchDemoAddress({ data: { path: href, to: 'demo' } })
      .then(({ path }) => {
        if (!live || path === href) return
        // Once each: a swap that swapped again would go round.
        swapped.current.add(path)
        void router.navigate({ href: path, replace: true })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [href, router])
  return null
}

/**
 * Links to other sites go nowhere while demo values are on: their addresses
 * are made up, and a made-up name can belong to someone else. The dashboard's
 * own pages, and the public site's (`orbit.oopc.cc/docs`), still open.
 */
function LinkGuard() {
  const { t } = useTranslation()
  useEffect(() => {
    const here = location.hostname
    const labels = here.split('.')
    const apex = labels.length > 2 ? labels.slice(1).join('.') : here
    const open = new Set([here, apex, `www.${apex}`])
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a) return
      let url: URL
      try {
        url = new URL(a.href, location.href)
      } catch {
        return
      }
      if (!/^https?:$/.test(url.protocol) || open.has(url.hostname)) return
      e.preventDefault()
      e.stopPropagation()
      toast(t('account.demoExternalLinksOff'), { id: 'demo-link', description: t('account.demoExternalLinksHint') })
    }
    document.addEventListener('click', onClick, true)
    document.addEventListener('auxclick', onClick, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('auxclick', onClick, true)
    }
  }, [t])
  return null
}

/** In the top bar while demo values or blur are on: says which, starts picking, and turns them off. Hidden when the tag is switched off. */
export function DemoTag() {
  const { t } = useTranslation()
  const v = useViewMode()
  if (!watched(v) || !v.tag) return null
  const label = v.mode === 'demo' && v.blur ? t('account.demoBlurTag') : v.mode === 'demo' ? t('account.demoTag') : t('account.blur')
  return (
    <span data-blur-ui="" data-capture-ignore="" className="flex h-7 shrink-0 items-center border border-signal-line bg-signal-soft pl-2 text-xs font-medium text-foreground" style={{ borderRadius: 4 }}>
      <EyeOff className="mr-1.5 size-3.5 text-signal-ink" aria-hidden />
      {label}
      <ScreenshotButton className="ml-1" />
      {v.blur && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label={t('command.pick')} onClick={startPicking} className="flex h-full items-center px-1.5 text-muted-foreground transition-colors hover:text-foreground">
              <Crosshair className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('command.pick')}</TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={t('account.disableDemoBlur')} onClick={() => toggleWatched(v)} className="flex h-full items-center px-1.5 text-muted-foreground transition-colors hover:text-foreground">
            <X className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{t('account.demoRealNamesShortcut')}</TooltipContent>
      </Tooltip>
    </span>
  )
}

function Row({ title, hint, checked, onChange, disabled }: { title: string; hint: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start justify-between gap-4 border-t py-3 first:border-t-0 first:pt-0', disabled && 'opacity-60')}>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} className="mt-0.5" />
    </label>
  )
}

/** Account → Demo and recording: demo values, blur, and what holds while either is on. */
export function DemoAndRecording() {
  const { t } = useTranslation()
  const v = useViewMode()
  const [busy, setBusy] = useState(false)
  const set = (next: ViewMode) => {
    setBusy(true)
    void switchView(v, next)
  }
  const on = v.mode === 'demo'
  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        id="demo-values"
        title={t('account.demoValues')}
        description={t('account.demoDescription')}
        hint={t('account.demoPersistence')}
      >
        <Row title={t('account.demoValues')} hint={on ? t('account.demoValuesOn') : t('account.demoValuesOff')} checked={on} onChange={(m) => set({ ...v, mode: m ? 'demo' : 'off' })} disabled={busy} />
        <DemoNames hidden={on || v.blur} />
      </SettingCard>
      <SettingCard
        id="blur"
        title={t('account.blur')}
        description={t('account.blurDescription')}
      >
        <Row title={t('account.blur')} hint={v.blur ? t('account.blurOn') : t('account.blurOff')} checked={v.blur} onChange={(b) => set({ ...v, blur: b })} disabled={busy} />
        {v.blur && <BlurSettings v={v} set={set} busy={busy} />}
      </SettingCard>
      <SettingCard id="while-on" title={t('account.demoWhileActive')}>
        <Row title={t('account.demoAllowChanges')} hint={t('account.demoAllowChangesHint')} checked={v.changes} onChange={(c) => set({ ...v, changes: c })} disabled={busy} />
        <Row title={t('account.demoTopBarTag')} hint={t('account.demoTopBarTagHint')} checked={v.tag} onChange={(t) => set({ ...v, tag: t })} disabled={busy} />
      </SettingCard>
    </div>
  )
}

/** A style's look over a name, at an opacity. */
function swatch(style: ViewMode['style'], opacity: number): CSSProperties {
  const ink = `color-mix(in oklch, var(--foreground) ${opacity}%, transparent)`
  if (style === 'blur') return { color: 'transparent', textShadow: `0 0 0.8em ${ink}, 0 0 0.8em ${ink}` }
  return { color: 'transparent', backgroundColor: style === 'marker' ? `color-mix(in oklch, var(--signal) ${opacity}%, transparent)` : ink }
}

function BlurSettings({ v, set, busy }: { v: ViewMode; set: (next: ViewMode) => void; busy: boolean }) {
  const { t } = useTranslation()
  const picks = usePicks()
  const [opacity, setOpacity] = useState(v.opacity)
  const toggleKind = (k: BlurKind, checked: boolean) => set({ ...v, kinds: checked ? [...v.kinds, k] : v.kinds.filter((x) => x !== k) })
  // At once on the page, saved for the next one without loading this one again.
  const changeOpacity = (o: number) => {
    const next = blurOpacity(o)
    setOpacity(next)
    previewOpacity(next)
    saveView({ ...v, opacity: next }, false)
  }
  const pages = new Map<string, number>()
  for (const p of picks.picks) pages.set(p.route, (pages.get(p.route) ?? 0) + 1)
  return (
    <div className="flex flex-col gap-5 border-t pt-4">
      <div>
        <p className="mb-2 text-xs font-medium text-muted-foreground">{t('account.blurStyle')}</p>
        <div className="flex flex-wrap gap-2">
          {BLUR_STYLES.map((st) => (
            <button
              key={st.key}
              type="button"
              disabled={busy}
              onClick={() => st.key !== v.style && set({ ...v, style: st.key, opacity })}
              aria-pressed={st.key === v.style}
              className={cn('flex items-center gap-2 border px-3 py-1.5 text-sm transition-colors', st.key === v.style ? 'border-signal bg-signal-soft' : 'hover:bg-muted')}
              style={{ borderRadius: 4 }}
            >
              <span data-blur-ui="" className="font-mono text-xs" style={swatch(st.key, opacity)} aria-hidden>
                my-project
              </span>
              {t(st.labelKey)}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between gap-3">
          <label htmlFor="blur-opacity" className="text-xs font-medium text-muted-foreground">
            {t('account.blurOpacity')}
          </label>
          <span className="font-mono text-xs tabular-nums">{opacity}%</span>
        </div>
        <div className="flex items-center gap-3">
          <input
            id="blur-opacity"
            type="range"
            min={20}
            max={100}
            step={5}
            value={opacity}
            onChange={(e) => changeOpacity(Number(e.target.value))}
            className="h-1.5 w-full max-w-xs cursor-pointer accent-[var(--signal)]"
          />
          <div className="flex gap-1">
            {[40, 70, 100].map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => changeOpacity(o)}
                aria-pressed={opacity === o}
                className={cn('border px-2 py-0.5 font-mono text-xs transition-colors', opacity === o ? 'border-signal bg-signal-soft' : 'hover:bg-muted')}
                style={{ borderRadius: 4 }}
              >
                {o}%
              </button>
            ))}
          </div>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">{t('account.blurOpacityHint')}</p>
      </div>
      <div>
        <p className="mb-2 text-xs font-medium text-muted-foreground">{t('account.blurAutomatic')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {BLUR_KINDS.map((k) => (
            <label key={k.key} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 accent-[var(--signal)]" checked={v.kinds.includes(k.key)} disabled={busy} onChange={(e) => toggleKind(k.key, e.target.checked)} />
              <span>
                <span className="block">{t(k.labelKey)}</span>
                <span className="block text-xs text-muted-foreground">{t(k.hintKey)}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
      <div>
        <p className="mb-2 text-xs font-medium text-muted-foreground">{t('account.blurPicked')}</p>
        <p className="text-xs text-muted-foreground">
          <Trans t={t} i18nKey="account.blurPickHint" values={{ command: t('command.pick') }} components={{ pick: <Crosshair className="inline size-3" aria-hidden /> }} />
        </p>
        {(pages.size > 0 || picks.words.length > 0) && (
          <ul className="mt-2 divide-y border text-sm" style={{ borderRadius: 4 }}>
            {[...pages].map(([route, n]) => (
              <li key={route} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span className="min-w-0 truncate">
                  {t('account.blurPickCount', { count: n, page: pageName(route, t) })}
                </span>
                <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => writePicks({ ...picks, picks: picks.picks.filter((p) => p.route !== route) })}>
                  {t('account.remove')}
                </button>
              </li>
            ))}
            {picks.words.map((w) => (
              <li key={w} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span className="min-w-0 truncate">
                  <span className="font-mono text-xs">{w}</span> <span className="text-muted-foreground">{t('account.blurEverywhere')}</span>
                </span>
                <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => writePicks({ ...picks, words: picks.words.filter((x) => x !== w) })}>
                  {t('account.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** Turn stable route segments into localized labels without exposing real names. */
const PAGE_LABEL: Readonly<Record<string, string>> = {
  'account': 'nav.account',
  'agents': 'nav.agents',
  'analytics': 'nav.analytics',
  'backups': 'nav.backups',
  'blocked': 'account.blurPageBlocked',
  'cache': 'nav.cache',
  'caches': 'account.blurPageCaches',
  'cdn': 'nav.cdn',
  'databases': 'account.blurPageDatabases',
  'ddos': 'account.blurPageDdos',
  'demo': 'nav.demo',
  'deployments': 'nav.deployments',
  'domains': 'nav.domains',
  'edge-config': 'account.blurPageEdgeConfig',
  'email': 'nav.email',
  'environment-variables': 'nav.env',
  'external-apis': 'account.blurPageExternalApis',
  'files': 'account.blurPageFiles',
  'firewall': 'nav.firewall',
  'functions': 'account.blurPageFunctions',
  'git': 'nav.git',
  'hosting': 'nav.hosting',
  'infrastructure': 'nav.infrastructure',
  'integrations': 'nav.integrations',
  'logs': 'nav.logs',
  'members': 'nav.members',
  'middleware': 'account.blurPageMiddleware',
  'new': 'account.blurPageNew',
  'notifications': 'nav.notifications',
  'observability': 'nav.observability',
  'overview': 'nav.overview',
  'projects': 'nav.projects',
  'queues': 'account.blurPageQueues',
  'redirects': 'nav.redirects',
  'requests': 'account.blurPageRequests',
  'routing': 'nav.routing',
  'routing-order': 'nav.order',
  'rules': 'nav.rules',
  'schedules': 'nav.schedules',
  'settings': 'nav.settings',
  'spend': 'nav.spend',
  'storage': 'nav.storage',
  'traffic': 'account.blurPageTraffic',
  'updates': 'nav.updates',
  'usage': 'nav.usage',
  'verify': 'account.blurPageVerify',
  'webhooks': 'nav.webhooks',
  'workflows': 'nav.workflows',
}

function pageName(route: string, t: TFunction): string {
  if (route === '*') return t('account.blurAllPages')
  const parts = route.replace(/^\/_app/, '').split('/').filter(Boolean)
  const project = parts[0] === 'projects' && parts[1] === '$project'
  const rest = parts.slice(project ? 2 : 0).filter((p) => !p.startsWith('$'))
  const labels = rest.length ? rest : [project ? 'overview' : 'projects']
  const page = labels.map((part) => t(PAGE_LABEL[part] ?? 'account.blurUnknownPage')).join(' › ')
  return t(project ? 'account.blurProjectPage' : 'account.blurDashboardPage', { page })
}

/* the names demo values use, and the ones chosen here */

type Chosen = Record<string, string>

function readChosen(): Chosen {
  if (typeof document === 'undefined') return {}
  const found = document.cookie.split('; ').find((c) => c.startsWith(`${NAMES_COOKIE}=`))
  if (!found) return {}
  try {
    const v = JSON.parse(decodeURIComponent(found.slice(NAMES_COOKIE.length + 1)))
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Chosen) : {}
  } catch {
    return {}
  }
}

function writeChosen(c: Chosen) {
  const secure = location.protocol === 'https:' ? '; secure' : ''
  const value = encodeURIComponent(JSON.stringify(c))
  document.cookie = Object.keys(c).length
    ? `${NAMES_COOKIE}=${value}; path=/; max-age=${400 * 24 * 60 * 60}; samesite=lax${secure}`
    : `${NAMES_COOKIE}=; path=/; max-age=0; samesite=lax${secure}`
}

const KIND_LABEL: Record<BlurKind | 'you' | 'team', string> = { you: 'account.demoKind_you', team: 'account.demoKind_team', u: 'account.demoKind_u', p: 'account.demoKind_p', d: 'account.demoKind_d', g: 'account.demoKind_g', n: 'account.demoKind_n' }

/**
 * Each real name and what demo values call it, which can be changed here (a
 * person's carries to their login): only with demo values and blur off, since
 * showing the real ones would defeat them.
 */
function DemoNames({ hidden }: { hidden: boolean }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { data, isPending } = useQuery({ ...q.demoNames(), enabled: !hidden })
  const [all, setAll] = useState(false)
  const [find, setFind] = useState('')
  const [editing, setEditing] = useState<{ id: string; value: string; error?: string } | null>(null)
  if (hidden) return <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">{t('account.demoNamesHidden')}</p>
  if (isPending || !data) return null
  const names = data.names
  if (!names.length) return null
  const needle = find.trim().toLowerCase()
  const matching = needle ? names.filter((n) => n.real.toLowerCase().includes(needle) || n.demo.toLowerCase().includes(needle)) : names
  const shown = all || needle ? matching : matching.slice(0, 12)

  const save = async (id: string, value: string | null) => {
    const name = value?.trim() ?? ''
    if (value !== null) {
      if (!name) return setEditing((e) => e && { ...e, error: 'account.demoNameRequired' })
      if (name.length > 60) return setEditing((e) => e && { ...e, error: 'account.demoNameTooLong' })
      const lower = name.toLowerCase()
      if (names.some((n) => n.real.toLowerCase() === lower)) return setEditing((e) => e && { ...e, error: 'account.demoNameIsReal' })
      if (names.some((n) => n.id !== id && n.demo.toLowerCase() === lower)) return setEditing((e) => e && { ...e, error: 'account.demoNameDuplicate' })
    }
    const chosen = readChosen()
    if (value === null) delete chosen[id]
    else chosen[id] = name
    writeChosen(chosen)
    setEditing(null)
    await client.invalidateQueries({ queryKey: ['demo-names'] })
  }

  return (
    <div className="mt-3 border-t pt-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{t('account.demoNamesHeading')}</p>
        <input
          type="search"
          value={find}
          onChange={(e) => setFind(e.target.value)}
          placeholder={t('account.demoFindName')}
          aria-label={t('account.demoFindName')}
          className="h-7 w-44 border bg-transparent px-2 text-xs outline-none focus:border-signal"
          style={{ borderRadius: 4 }}
        />
      </div>
      <div className="overflow-hidden border text-sm" style={{ borderRadius: 4 }}>
        <table className="w-full table-fixed">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-24 px-3 py-1.5 font-medium">{t('account.demoNameKind')}</th>
              <th className="px-3 py-1.5 font-medium">{t('account.demoNameReal')}</th>
              <th className="px-3 py-1.5 font-medium">{t('account.demoNameShown')}</th>
              <th className="w-32 px-3 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {shown.map((n) => (
              <tr key={n.id} className="border-t align-top">
                <td className="px-3 py-1.5 text-xs text-muted-foreground">{t(KIND_LABEL[n.kind])}</td>
                <td className="truncate px-3 py-1.5 font-mono text-xs" data-demo-real={n.real}>
                  {n.real}
                </td>
                <td className="px-3 py-1.5 font-mono text-xs">
                  {editing?.id === n.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void save(n.id, editing.value)
                      }}
                    >
                      <input
                        autoFocus
                        value={editing.value}
                        maxLength={60}
                        onChange={(e) => setEditing({ id: n.id, value: e.target.value })}
                        onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                        aria-label={t('account.demoNameInput', { name: n.real })}
                        className="h-6 w-full border bg-transparent px-1.5 outline-none focus:border-signal"
                        style={{ borderRadius: 3 }}
                      />
                      {editing.error && <span className="mt-1 block font-sans text-error">{t(editing.error)}</span>}
                    </form>
                  ) : (
                    <span className="block truncate">
                      {n.demo}
                      {n.chosen && <span className="ml-1.5 font-sans text-muted-foreground">{t('account.demoNameCustom')}</span>}
                    </span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-right text-xs whitespace-nowrap">
                  {editing?.id === n.id ? (
                    <>
                      <button type="button" className="text-foreground hover:underline" onClick={() => void save(n.id, editing.value)}>
                        {t('account.save')}
                      </button>
                      <button type="button" className="ml-2 text-muted-foreground hover:text-foreground" onClick={() => setEditing(null)}>
                        {t('account.cancel')}
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setEditing({ id: n.id, value: n.demo })}>
                        {t('account.change')}
                      </button>
                      {n.chosen && (
                        <button type="button" className="ml-2 text-muted-foreground hover:text-foreground" onClick={() => void save(n.id, null)}>
                          {t('account.reset')}
                        </button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!needle && matching.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="mt-2 text-xs text-muted-foreground hover:text-foreground">
          {t('account.demoShowAll', { count: matching.length })}
        </button>
      )}
      {needle && !matching.length && <p className="mt-2 text-xs text-muted-foreground">{t('account.demoNamesEmpty')}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{t('account.demoNamesBrowser')}</p>
    </div>
  )
}
