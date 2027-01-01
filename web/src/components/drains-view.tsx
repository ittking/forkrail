/*
 * Project Settings → Drains: where the routers send this project's logs or Web Analytics events
 * (`lib/drains.ts`). A list of the project's drains with what each delivered in the last day, and
 * a side panel in three steps to add or edit one, as Vercel's: the data, what of it, and where.
 * A new drain's signing secret is shown once. Looking is anyone's; changing is a member's.
 */

import { useEffect, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { localizeError } from '#/i18n/errors'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { Activity, BarChart3, Ellipsis, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'

import { Tag } from '#/components/common'
import { CopyLink } from '#/components/protection'
import { SettingCard } from '#/components/settings'
import { ConfirmDialog } from '#/components/staged'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { Label } from '#/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '#/components/ui/sheet'
import { Skeleton } from '#/components/ui/skeleton'
import { Switch } from '#/components/ui/switch'
import { Textarea } from '#/components/ui/textarea'
import { ago, bytes, compactFor, dateTime, useNow } from '#/lib/format'
import { changesProjects, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'
import { askDrains, q } from '#/lib/api'
import { say } from '#/lib/place'
import {
  DRAINS_DOCS,
  ENVIRONMENTS,
  MAX_DRAINS,
  MAX_NAME,
  SOURCES,
  TYPES,
  type Drain,
  type DrainFormat,
  type DrainList,
  type Deliveries,
  type DrainState,
  type DrainType,
  type Environment,
  type Source,
  type Tested,
  headersOf,
  originOf,
  stateOf,
  urlProblem,
} from '#/lib/drains'

type Listed = DrainList['drains'][number]

const STATE_TONE: Record<DrainState, 'success' | 'error' | 'plain'> = { active: 'success', failing: 'error', paused: 'plain', waiting: 'plain' }
const TYPE_ICON: Record<DrainType, typeof Activity> = { log: Activity, analytics: BarChart3 }

/** The URL as a row shows it: no query string, which often holds a key. */
function shortUrl(url: string) {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return url
  }
}

/** Ask for a test and follow it until a router has sent it (a few seconds), up to half a minute. */
function useTests(project: string) {
  const [tests, setTests] = useState<Record<string, Tested>>({})
  const run = async (drain: string, given?: string) => {
    setTests((t) => ({ ...t, [drain]: { pending: true } }))
    try {
      const test = given ?? (await askDrains<{ test: string }>({ op: 'test', project, id: drain })).test
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 1_500))
        const r = await askDrains<Tested>({ op: 'tested', project, id: drain, test })
        if (!r.pending) return setTests((t) => ({ ...t, [drain]: r }))
      }
      setTests((t) => ({ ...t, [drain]: { pending: false, ok: false, error: 'no answer yet. Try again in a minute' } }))
    } catch (e) {
      setTests((t) => ({ ...t, [drain]: { pending: false, ok: false, error: (e as Error).message } }))
    }
  }
  return { tests, run }
}

export function DrainsCard({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const role = useRole()
  const may = changesProjects(role)
  const { data, isPending, error } = useQuery(q.drains(project))
  const now = useNow(data?.now ?? Date.now(), 30_000)
  const { tests, run } = useTests(project)
  const [editing, setEditing] = useState<Listed | 'new' | null>(null)
  const [made, setMade] = useState<{ name: string; secret: string } | null>(null)
  const [showMade, setShowMade] = useState(false)
  const [deleting, setDeleting] = useState<Listed | null>(null)
  const drains = data?.drains ?? []
  const full = drains.length >= MAX_DRAINS
  const refresh = () => client.invalidateQueries({ queryKey: ['drains', project] })

  const pause = async (d: Listed, paused: boolean) => {
    try {
      await askDrains({ op: 'update', project, id: d.id, paused })
      await refresh()
      toast.success(paused ? t('workflow.drainPaused', { name: d.name }) : t('workflow.drainResumed', { name: d.name }))
    } catch (e) {
      toast.error(paused ? t('workflow.drainPauseFailed', { name: d.name }) : t('workflow.drainResumeFailed', { name: d.name }), { description: localizeError(e instanceof Error ? e.message : String(e), i18n.language), duration: 15_000 })
    }
  }
  const remove = async (d: Listed) => {
    try {
      await askDrains({ op: 'delete', project, id: d.id })
      await refresh()
      toast.success(t('workflow.drainDeleted', { name: d.name }))
    } catch (e) {
      toast.error(t('workflow.drainDeleteFailed', { name: d.name }), { description: localizeError(e instanceof Error ? e.message : String(e), i18n.language), duration: 15_000 })
      return false
    }
  }

  return (
    <SettingCard
      title={t('workflow.drains')}
      description={t('workflow.drainsDescription')}
      hint={
        !may ? (
          t('workflow.drainsPermission', { role: t(role === 'Developer' ? 'workflow.roleDeveloper' : 'workflow.roleViewer') })
        ) : (
          <>
            {t('workflow.drainsLimit', { limit: MAX_DRAINS })}{' '}
            <a href={DRAINS_DOCS} target="_blank" rel="noreferrer" className="font-medium text-foreground underline-offset-4 hover:underline">
              {t('nav.docs')}
            </a>
          </>
        )
      }
      action={
        may && (
          <Button size="sm" onClick={() => setEditing('new')} disabled={full || isPending}>
            <Plus />
            {t('workflow.addDrain')}
          </Button>
        )
      }
    >
      {error ? (
        <p className="text-sm text-error">{t('workflow.drainsReadFailed', { error: localizeError((error as Error).message, i18n.language) })}</p>
      ) : isPending ? (
        <div className="divide-y rounded-xl border">
          {['w-32', 'w-24'].map((w) => (
            <div key={w} className="flex items-center gap-3 px-4 py-3.5">
              <Skeleton className="size-4 rounded-full" />
              <Skeleton className={`h-4 ${w}`} />
              <Skeleton className="ml-auto h-5 w-16 rounded-full" />
            </div>
          ))}
        </div>
      ) : drains.length > 0 ? (
        <ul className="divide-y rounded-xl border">
          {drains.map((d) => (
            <DrainRow
              key={d.id}
              d={d}
              now={now}
              test={tests[d.id]}
              actions={
                may && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t('workflow.actionsFor', { name: d.name })}>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem disabled={d.paused || tests[d.id]?.pending} onSelect={() => void run(d.id)}>
                        {t('workflow.sendTest')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setEditing(d)}>{t('workflow.edit')}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void pause(d, !d.paused)}>
                        {d.paused ? t('workflow.resume') : t('workflow.pause')}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(d)}>
                        {t('workflow.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )
              }
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t('workflow.noDrains')}</p>
      )}
      {may && full && <p className="mt-2 text-xs text-muted-foreground">{t('workflow.drainsAtLimit', { limit: MAX_DRAINS })}</p>}

      {editing && (
        <DrainEditor
          project={project}
          drain={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={async (r) => {
            setEditing(null)
            await refresh()
            if (r.secret) {
              setMade({ name: r.drain.name, secret: r.secret })
              setShowMade(true)
              if (r.drain.test) void run(r.drain.id, r.drain.test.id)
            } else toast.success(t('workflow.drainSaved', { name: r.drain.name }))
          }}
        />
      )}

      <Dialog open={showMade} onOpenChange={setShowMade}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('workflow.drainAdded', { name: made?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('workflow.drainSecretHint')}</DialogDescription>
          </DialogHeader>
          <code className="block rounded-lg border bg-muted/40 px-3 py-2.5 font-mono text-xs break-all">{made?.secret}</code>
          <p className="text-xs text-muted-foreground">{t('workflow.drainTestOnItsWay')}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowMade(false)}>
              {t('workflow.done')}
            </Button>
            <CopyLink load={async () => made?.secret ?? ''} label={t('workflow.copySecret')} />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {deleting && (
        <ConfirmDialog
          title={t('workflow.deleteDrain', { name: deleting.name })}
          description={t('workflow.deleteDrainHint')}
          label={t('workflow.delete')}
          busy={t('workflow.deleting')}
          destructive
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
    </SettingCard>
  )
}

function drainFailure(deliveries: Deliveries, t: TFunction, language: string) {
  if (deliveries.lastStatus > 0) return t('workflow.drainDeliveryCode', { status: deliveries.lastStatus })
  if (!deliveries.lastError) return t('workflow.drainNoAnswer')
  const error = localizeError(deliveries.lastError, language)
  return language === 'en' ? `${error.charAt(0).toUpperCase()}${error.slice(1)}.`.replace(/\.\.$/, '.') : error
}

function drainTestResult(test: Tested, t: TFunction, language: string) {
  if (test.pending) return t('workflow.drainTestSending')
  if (test.ok) return test.ms === undefined
    ? t('workflow.drainTestDelivered', { status: test.status ?? 200 })
    : t('workflow.drainTestDeliveredWithTiming', { status: test.status ?? 200, ms: test.ms })
  if (test.status) return t('workflow.drainTestCode', { status: test.status })
  const error = !test.error ? t('workflow.drainNoAnswer')
    : test.error === 'no answer yet. Try again in a minute' ? t('workflow.drainTestTimeout')
    : localizeError(test.error, language)
  return t('workflow.drainTestFailed', { error })
}

function DrainRow({ d, now, test, actions }: { d: Listed; now: number; test?: Tested; actions: ReactNode }) {
  const { t, i18n } = useTranslation()
  const state = stateOf(d, d.deliveries)
  const r = d.deliveries
  const Icon = TYPE_ICON[d.type]
  const what = [
    t(`workflow.drainType_${d.type}`),
    d.type === 'log' && d.sources.length > 0 ? d.sources.map((s) => t(`workflow.drainSource_${s}`)).join(', ') : null,
    d.environments.length === 1 ? t(`workflow.${d.environments[0]}`) : null,
    d.sample < 100 ? t('workflow.sampled', { sample: d.sample }) : null,
  ].filter(Boolean)
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate text-sm font-medium">{d.name}</p>
          <Tag tone={STATE_TONE[state]}>{t(`workflow.drainState_${state}`)}</Tag>
        </div>
        <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground" title={shortUrl(d.url)}>
          {shortUrl(d.url)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{what.join(' · ')}</p>
        {r && (
          <p className="mt-1 text-xs text-muted-foreground">
            {state === 'failing' ? (
              <span className="text-error" title={r.lastAt ? dateTime(r.lastAt, i18n.language) : undefined}>
                {r.lastAt ? t('workflow.drainFailureAt', { error: drainFailure(r, t, i18n.language), when: ago(r.lastAt, now, i18n.language) }) : drainFailure(r, t, i18n.language)}
              </span>
            ) : r.lastDeliveredAt ? (
              <span title={dateTime(r.lastDeliveredAt, i18n.language)}>{t('workflow.drainLastDelivery', { when: ago(r.lastDeliveredAt, now, i18n.language) })}</span>
            ) : null}
            {r.records > 0 && (
              <span>
                {' '}
                · {t('workflow.drainRecordsDay', { records: compactFor(r.records, i18n.language), bytes: bytes(r.bytes) })}
              </span>
            )}
            {r.dropped > 0 && <span className="text-warning"> · {t('workflow.drainDroppedDay', { records: compactFor(r.dropped, i18n.language) })}</span>}
          </p>
        )}
        {test && (
          <p className={cn('mt-1 flex items-center gap-1.5 text-xs', test.pending ? 'text-muted-foreground' : test.ok ? 'text-success' : 'text-error')}>
            {test.pending && <Loader2 className="size-3 animate-spin" />}
            {drainTestResult(test, t, i18n.language)}
          </p>
        )}
      </div>
      {actions}
    </li>
  )
}

/* ── adding and editing ──────────────────────────────────────── */

type Form = {
  type: DrainType
  name: string
  sources: Source[]
  environments: Environment[]
  sample: string
  url: string
  format: DrainFormat
  gzip: boolean
  headers: string
  /** Editing: the headers are replaced only when this is on. */
  replaceHeaders: boolean
  newSecret: boolean
}

const ALL_SOURCES = SOURCES.map((s) => s.value)
const ALL_ENVIRONMENTS = ENVIRONMENTS.map((e) => e.value)

function formOf(d: Drain | null): Form {
  return {
    type: d?.type ?? 'log',
    name: d?.name ?? '',
    sources: d ? (d.sources.length ? d.sources : ALL_SOURCES) : ALL_SOURCES,
    environments: d ? (d.environments.length ? d.environments : ALL_ENVIRONMENTS) : ALL_ENVIRONMENTS,
    sample: String(d?.sample ?? 100),
    url: d?.url ?? '',
    format: d?.format ?? 'json',
    gzip: d?.gzip ?? true,
    headers: '',
    replaceHeaders: !d,
    newSecret: false,
  }
}

/** All picked is none sent: every one, new sources included. */
const pickedOf = <T extends string>(picked: T[], all: T[]): T[] => (picked.length === all.length ? [] : [...picked].sort())

function drainValidationError(message: string, t: TFunction, language: string) {
  switch (message) {
    case 'The URL is too long.': return t('workflow.urlTooLong')
    case 'The URL must start with https://.': return t('workflow.urlHttps')
    case 'Not a URL.': return t('workflow.invalidUrl')
    case 'No user or password in the URL.': return t('workflow.urlCredentials')
    case 'A private address.': return t('workflow.privateAddress')
    case 'Not a public name.': return t('workflow.nonPublicName')
    case 'Each header once.': return t('workflow.uniqueHeaders')
  }
  let match = /^Header “(.*)”: letters, digits, - and _ only\.$/.exec(message)
  if (match) return t('workflow.headerNameInvalid', { name: match[1] })
  match = /^(.*) is set by Forkrail\.$/.exec(message)
  if (match) return t('workflow.headerReserved', { name: match[1] })
  match = /^(.*): the value is too long or has a line break\.$/.exec(message)
  if (match) return t('workflow.headerValueInvalid', { name: match[1] })
  match = /^“(.*)”: write each header as Name: Value\.$/.exec(message)
  if (match) return t('workflow.headerSyntax', { line: match[1] })
  match = /^At most (\d+) headers\.$/.exec(message)
  if (match) return t('workflow.headerLimit', { count: Number(match[1]) })
  return localizeError(message, language)
}

function problemOf(f: Form, replaceHeaders: boolean, t: TFunction, language: string): string | null {
  if (!f.name.trim()) return t('workflow.drainNameRequired')
  if (f.type === 'log' && f.sources.length === 0) return t('workflow.drainSourceRequired')
  if (f.environments.length === 0) return t('workflow.drainEnvironmentRequired')
  const sample = Number(f.sample)
  if (!Number.isInteger(sample) || sample < 1 || sample > 100) return t('workflow.drainSampleRange')
  if (!f.url.trim()) return t('workflow.drainUrlRequired')
  const url = urlProblem(f.url.trim())
  if (url) return drainValidationError(url, t, language)
  const headerProblem = replaceHeaders ? headersOf(f.headers).problem : null
  if (headerProblem) return drainValidationError(headerProblem, t, language)
  return null
}

function Step({ n, title, description, children }: { n: number; title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-b px-6 py-5 last:border-0">
      <div className="flex items-start gap-3">
        <span className="tnum flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium text-muted-foreground">{n}</span>
        <div>
          <h3 className="text-sm font-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
      </div>
      <div className="grid gap-4 sm:pl-9">{children}</div>
    </section>
  )
}

function Checks<T extends string>({ items, picked, onChange, label }: { items: { value: T; label: string; about?: string }[]; picked: T[]; onChange: (v: T[]) => void; label: string }) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="grid gap-1.5 sm:grid-cols-2">
        {items.map((i) => (
          <label key={i.value} className="flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm has-[[data-state=checked]]:border-foreground/30">
            <Checkbox className="mt-0.5" checked={picked.includes(i.value)} onCheckedChange={(on) => onChange(on ? [...picked, i.value] : picked.filter((x) => x !== i.value))} />
            <span className="min-w-0">
              <span className="block">{i.label}</span>
              {i.about && <span className="block text-xs text-muted-foreground">{i.about}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

type Saved = { drain: Drain; secret?: string }

function DrainEditor({ project, drain, onClose, onSaved }: { project: string; drain: Drain | null; onClose: () => void; onSaved: (r: Saved) => void }) {
  const { t, i18n } = useTranslation()
  const [f, setF] = useState<Form>(() => formOf(drain))
  const [working, setWorking] = useState(false)
  const [tried, setTried] = useState(false)
  const set = (patch: Partial<Form>) => setF((x) => ({ ...x, ...patch }))
  // Header values go only to the host they were added for: another host needs them again.
  const moved = !!drain?.headers.length && !!f.url.trim() && originOf(f.url) !== originOf(drain.url)
  const replaceHeaders = f.replaceHeaders || moved
  const problem = problemOf(f, replaceHeaders, t, i18n.language)
  useEffect(() => setTried(false), [f.type])

  const save = async () => {
    setTried(true)
    if (problem) return
    setWorking(true)
    const settings = {
      name: f.name.trim(),
      url: f.url.trim(),
      format: f.format,
      gzip: f.gzip,
      sources: f.type === 'log' ? pickedOf(f.sources, ALL_SOURCES) : [],
      environments: pickedOf(f.environments, ALL_ENVIRONMENTS),
      sample: Number(f.sample),
      ...(replaceHeaders ? { headers: headersOf(f.headers).headers } : {}),
    }
    try {
      if (!drain) {
        const r = await askDrains<Saved>({ op: 'create', project, type: f.type, headers: [], ...settings })
        onSaved(r)
      } else {
        const secret = f.newSecret ? randomSecret() : undefined
        const r = await askDrains<{ drain: Drain }>({ op: 'update', project, id: drain.id, ...settings, ...(secret ? { secret } : {}) })
        onSaved({ drain: r.drain, secret })
      }
    } catch (e) {
      toast.error(drain ? t('workflow.drainSaveFailed', { name: drain.name }) : t('workflow.noDrainAdded'), { description: localizeError(e instanceof Error ? e.message : String(e), i18n.language), duration: 15_000 })
    } finally {
      setWorking(false)
    }
  }

  return (
    <Sheet open onOpenChange={(open) => !open && !working && onClose()}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-2xl" showCloseButton={!working}>
        <SheetHeader className="border-b px-6 py-5">
          <SheetTitle className="title">{drain ? t('workflow.editDrain', { name: drain.name }) : t('workflow.addDrain')}</SheetTitle>
          <SheetDescription>{t('workflow.drainBatchHint')}</SheetDescription>
        </SheetHeader>
        <form
          id="drain-form"
          className="scroll-thin min-h-0 flex-1 overflow-y-auto"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Step n={1} title={t('workflow.chooseDrainData')} description={drain ? t('workflow.drainTypeLocked') : t('workflow.oneTypePerDrain')}>
            <div role="radiogroup" aria-label={t('workflow.data')} className="grid gap-2 sm:grid-cols-2">
              {TYPES.map(({ value }) => {
                const Icon = TYPE_ICON[value]
                const on = f.type === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={!!drain && !on}
                    onClick={() => set({ type: value })}
                    className={cn(
                      'flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      on ? 'border-foreground/40 bg-muted/50' : 'hover:bg-muted/40',
                      !!drain && !on && 'opacity-50',
                    )}
                  >
                    <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{t(`workflow.drainType_${value}`)}</span>
                      <span className="block text-xs text-muted-foreground">{t(`workflow.drainTypeAbout_${value}`)}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          </Step>

          <Step n={2} title={t('workflow.configureDrain')}>
            <div className="grid gap-2">
              <Label htmlFor="drain-name">{t('common.name')}</Label>
              <Input id="drain-name" value={f.name} onChange={(e) => set({ name: e.target.value.slice(0, MAX_NAME) })} placeholder="Datadog" autoComplete="off" autoFocus={!drain} />
            </div>
            {f.type === 'log' && <Checks label={t('workflow.sources')} items={SOURCES.map(({ value }) => ({ value, label: t(`workflow.drainSource_${value}`), about: t(`workflow.drainSourceAbout_${value}`) }))} picked={f.sources} onChange={(sources) => set({ sources })} />}
            <Checks label={t('workflow.environments')} items={ENVIRONMENTS.map(({ value }) => ({ value, label: t(`workflow.${value}`) }))} picked={f.environments} onChange={(environments) => set({ environments })} />
            <div className="grid gap-2">
              <Label htmlFor="drain-sample">{t('workflow.sampling')}</Label>
              <InputGroup className="w-36">
                <InputGroupInput id="drain-sample" inputMode="numeric" value={f.sample} onChange={(e) => set({ sample: e.target.value.replace(/[^0-9]/g, '').slice(0, 3) })} />
                <InputGroupAddon align="inline-end">
                  <InputGroupText>%</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
              <p className="text-xs text-muted-foreground">{f.type === 'log' ? t('workflow.logSamplingHint') : t('workflow.analyticsSamplingHint')}</p>
            </div>
          </Step>

          <Step n={3} title={t('workflow.configureDestination')}>
            <div className="grid gap-2">
              <Label htmlFor="drain-url">{t('workflow.endpointUrl')}</Label>
              <Input id="drain-url" value={f.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://example.com/drain" className="font-mono text-xs md:text-xs" spellCheck={false} autoComplete="off" />
            </div>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
              <div className="grid gap-2">
                <Label>{t('workflow.format')}</Label>
                <Select value={f.format} onValueChange={(v) => set({ format: v as DrainFormat })}>
                  <SelectTrigger className="w-44" aria-label={t('workflow.format')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="json">{t('workflow.jsonArray')}</SelectItem>
                    <SelectItem value="ndjson">NDJSON</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <label className="flex h-9 items-center gap-2.5 text-sm">
                <Switch checked={f.gzip} onCheckedChange={(gzip) => set({ gzip })} size="sm" />
                {t('workflow.gzipPayloads')}
              </label>
            </div>
            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="drain-headers">{t('workflow.customHeaders')}</Label>
                {drain && !replaceHeaders && (
                  <Button type="button" variant="outline" size="xs" onClick={() => set({ replaceHeaders: true })}>
                    {t('workflow.replace')}
                  </Button>
                )}
              </div>
              {moved && !f.replaceHeaders && <p className="text-xs text-muted-foreground">{t('workflow.headersMovedHint')}</p>}
              {replaceHeaders ? (
                <Textarea
                  id="drain-headers"
                  value={f.headers}
                  onChange={(e) => set({ headers: e.target.value })}
                  rows={3}
                  className="min-h-9 rounded-2xl py-2 font-mono text-xs md:text-xs"
                  placeholder={'Authorization: Bearer …'}
                  spellCheck={false}
                />
              ) : (
                <p className="text-xs text-muted-foreground">{drain?.headers.length ? t('workflow.hiddenHeaders', { headers: drain.headers.join(', ') }) : t('workflow.noHeaders')}</p>
              )}
              <p className="text-xs text-muted-foreground">{t('workflow.headersHint')}</p>
            </div>
            {drain && (
              <label className="flex items-start gap-2.5 text-sm">
                <Checkbox className="mt-0.5" checked={f.newSecret} onCheckedChange={(on) => set({ newSecret: on === true })} />
                <span>
                  {t('workflow.newSigningSecret')}
                  <span className="block text-xs text-muted-foreground">{t('workflow.newSigningSecretHint')}</span>
                </span>
              </label>
            )}
          </Step>
        </form>
        <SheetFooter className="flex-row items-center justify-between gap-3 border-t bg-muted/40 px-6 py-4">
          <p className={cn('min-w-0 text-xs text-muted-foreground', tried && problem && 'text-error')}>{tried && problem ? problem : drain ? say(t('workflow.changesReachRouters'), t('workflow.changesTakeEffect')) : t('workflow.testAfterAdding')}</p>
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={working}>
              {t('workflow.cancel')}
            </Button>
            <Button type="submit" form="drain-form" disabled={working}>
              {working ? (
                <>
                  <Loader2 className="animate-spin" /> {t('workflow.saving')}
                </>
              ) : drain ? (
                t('workflow.save')
              ) : (
                t('workflow.addDrain')
              )}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

/** A new signing secret, made in the browser and sent once: 24 random bytes as hex. */
function randomSecret() {
  const b = crypto.getRandomValues(new Uint8Array(24))
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}
