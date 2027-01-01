import { SuggestionInput } from '#/components/ui/suggestion-input'
/*
 * The Firewall section's DDoS tab: the routers' own limits on each address.
 * A project has the install's (an owner changes those here, or pauses them
 * from the CLI) until a member gives it its own, counted for it alone, for a
 * busy API say. The limits, this project's system bypasses (both apply at
 * once), what the limits refused over the window on every router (an address
 * is counted across all projects), the addresses refused most, and the
 * minutes a router warned of an attack.
 */

import { ConfirmDialog, failed } from './staged'
import type { TFunction } from 'i18next'
import { remainingTime, firewallError, InfoTip, RangePicker, Unavailable, useAttackMode } from './firewall-section'
import { useTranslation } from 'react-i18next'
import { useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { BellOff, Cable, CircleAlert, Loader2, Plus, ShieldCheck, ShieldOff, Siren, SlidersHorizontal, Timer, Trash2, type LucideIcon } from 'lucide-react'
import { toast } from 'sonner'

import { askFirewall, q } from '#/lib/api'
import { type FwRange, type Mitigations, SHIELD_RANGES, type ShieldLimits, type SystemBypass, untilSeconds } from '#/lib/firewall'
import { ago, compact, dateTime, hourMin, num, useNow } from '#/lib/format'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'
import { say } from '#/lib/place'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Legend, StackedColumns } from './charts'
import { Panel, Segmented, Stat, Tag } from './common'
import { Bone, ChartSkeleton, StatsSkeleton } from './skeletons'
import { DdosNote } from './firewall-ddos-note'

const SERIES = [
  { key: 'requests', label: 'fire.requests', color: 'var(--error)' },
  { key: 'connections', label: 'fire.connections', color: 'var(--tint-rose)' },
]

export function FirewallDdos({ project, range }: { project: string; range: FwRange }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const shield = useQuery(q.firewallShield(range))
  const series = SERIES.map((series) => ({ ...series, label: t(series.label) }))
  const d = shield.data
  const now = useNow(d?.now ?? 0, 30_000)
  const setRange = (r: FwRange) => void navigate({ to: '/projects/$project/firewall/ddos', params: { project }, search: { range: r }, replace: true, resetScroll: false })

  return (
    <>
      <DdosNote />

      <Limits project={project} />

      <SystemBypasses project={project} />

      <Panel className="mt-6 overflow-hidden">
        <Heading
          title={t('fire.refused')}
          tag={t('fire.allProjects')}
          tip={say(t('fire.ddosRefusedInstallTip'), t('fire.ddosRefusedServerTip'))}
          actions={
            <div className="flex items-center gap-2">
              {shield.isFetching && d && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
              <RangePicker value={range} onChange={setRange} />
            </div>
          }
        />
        {shield.isError ? (
          <Unavailable error={shield.error} />
        ) : !d ? (
          <div className="p-5">
            <StatsSkeleton />
            <ChartSkeleton height={180} className="mt-6" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-x-6 gap-y-5 p-5 sm:grid-cols-4">
              <Stat label={t('fire.requestsRefused')} value={compact(d.totals.requests)} />
              <Stat label={t('fire.connectionsRefused')} value={compact(d.totals.connections)} />
              <Stat label={t('fire.addressesBlocked')} value={num(d.totals.blocks)} />
              <Stat label={t('fire.attackAlerts')} value={num(d.episodes.length)} tone={d.episodes.length ? 'error' : undefined} />
            </div>
            <div className="border-t px-3 pt-3 pb-2">
              <div className="mb-1 flex justify-end px-2">
                <Legend series={series} />
              </div>
              <StackedColumns points={d.buckets.map((b) => ({ t: b.t, values: [b.requests, b.connections] }))} series={series} bucketMs={d.bucketMs} height={190} unit={t('fire.refusedUnit')} />
            </div>
          </>
        )}
      </Panel>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <Panel className="flex h-full min-w-0 flex-col overflow-hidden">
          <Heading title={t('fire.topRefusedAddresses')} tip="An IPv6 address counts by its /64. Hover a row for when it was first and last seen." />
          {shield.isError ? (
            <Unavailable error={shield.error} compact />
          ) : !d ? (
            <div className="divide-y">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="flex items-center gap-4 px-5 py-3.5">
                  <Bone className="w-32" />
                  <Bone className="ml-auto w-16" />
                </div>
              ))}
            </div>
          ) : d.addresses.length === 0 ? (
            <EmptyState icon={ShieldCheck}>{t('fire.noAddressExceededLimit')}</EmptyState>
          ) : (
            <>
              <div className="hidden grid-cols-[minmax(0,1fr)_80px_96px_60px_minmax(0,140px)] gap-x-4 border-b px-5 py-2 text-xs font-medium text-muted-foreground sm:grid">
                <span>{t('fire.address')}</span>
                <span className="text-right">{t('fire.requests')}</span>
                <span className="text-right">{t('fire.connections')}</span>
                <span className="text-right">{t('fire.blocks')}</span>
                <span>{t('fire.status')}</span>
              </div>
              <ol>
                {d.addresses.slice(0, 10).map((a) => (
                  <li
                    key={a.ip}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b px-5 py-2.5 text-sm last:border-0 sm:grid-cols-[minmax(0,1fr)_80px_96px_60px_minmax(0,140px)]"
                    title={t(a.regions.length ? 'fire.firstLastSeenRegions' : 'fire.firstLastSeen', { first: dateTime(a.first, i18n.language), last: dateTime(a.last, i18n.language), regions: new Intl.ListFormat(i18n.language).format(a.regions) })}
                  >
                    <span className="truncate font-mono text-xs text-foreground">{a.ip}</span>
                    <span className="tnum text-right text-xs sm:text-sm">
                      <span className="hidden sm:inline">{compact(a.requests)}</span>
                      <span className="sm:hidden">{t('fire.ddosRefusedCounts', { requests: compact(a.requests), connections: compact(a.connections) })}</span>
                    </span>
                    <span className="tnum hidden text-right sm:block">{compact(a.connections)}</span>
                    <span className="tnum hidden text-right sm:block">{a.blocks || '–'}</span>
                    <span className="col-span-2 sm:col-span-1">
                      {a.blockedUntil && a.blockedUntil > now ? (
                        <Tag tone="error" title={t('fire.untilDate', { time: dateTime(a.blockedUntil, i18n.language) })}>
                          <Timer />
                          {t('fire.ddosBlockedRemaining', { duration: remainingTime(a.blockedUntil, now, t) })}
                        </Tag>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t('fire.seenAgo', { when: ago(a.last, now, i18n.language) })}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </Panel>
        <Episodes episodes={d?.episodes} error={shield.isError ? shield.error : null} now={now} />
      </div>

    </>
  )
}

/** A panel's title, with a word beside it and the rest behind ⓘ. */
function Heading({ title, tag, tip, actions }: { title: string; tag?: string; tip?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b px-5 py-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="title">{title}</h2>
        {tag && <Tag className="h-5 px-1.5 text-2xs">{tag}</Tag>}
        {tip && <InfoTip>{tip}</InfoTip>}
      </div>
      {actions}
    </div>
  )
}

function EmptyState({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" />
      </span>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  )
}

/**
 * The routers' limits for this project: whether they're on, the numbers in force, and the way to
 * change them: the project's own for a member, the install's (every project without its own) for
 * an owner. A control function from before projects had their own answers the install's alone.
 */
function Limits({ project }: { project: string }) {
  const { t } = useTranslation()
  const { data, now } = useAttackMode(project)
  const role = useRole()
  const [editing, setEditing] = useState<'project' | 'install' | null>(null)
  const pausedUntil = untilSeconds(data?.paused_until)
  const paused = !!data?.paused && (!pausedUntil || pausedUntil > now)
  // A control function from before the limits were editable doesn't say: they're the defaults then.
  const l = data ? (data.limits ?? OLD_DEFAULTS) : undefined
  const editable = !!data?.limits
  const own = !!l?.project
  const changed = (k: 'connections' | 'requests' | 'block_s') => !!l && l[k] !== l.defaults[k]
  // The install's own, which a project's `defaults` are: what an owner changes for every project.
  const install: ShieldLimits | undefined = l && own ? { ...l, ...l.defaults, project: undefined, max: undefined, custom: false } : l
  const tiles: { key: string; icon: LucideIcon; tone?: 'success' | 'warning'; figure: string; label: string; custom?: boolean; tip: string }[] = [
    {
      key: 'state',
      icon: paused ? ShieldOff : ShieldCheck,
      tone: paused ? 'warning' : 'success',
      figure: paused ? t('fire.paused') : t('fire.active'),
      label: paused && pausedUntil ? t('fire.untilUtc', { time: hourMin(pausedUntil) }) : t('fire.alwaysAllProjects'),
      tip: own
        ? say(t('fire.ddosOwnInstallTip'), t('fire.ddosOwnServerTip'))
        : say(t('fire.sharedRouterLimits'), t('fire.sharedServerLimits')),
    },
    {
      key: 'connections',
      icon: Cable,
      figure: l ? num(l.connections) : '…',
      label: t('fire.openConnectionsPerAddress'),
      custom: changed('connections'),
      tip: t('fire.closeExcessConnections'),
    },
    {
      key: 'requests',
      icon: Siren,
      figure: l ? num(l.requests) : '…',
      label: l ? t('fire.requestsBeforeBlock', { seconds: l.window_s, duration: blockText(l.block_s, t) }) : t('fire.requestsPerTenSeconds'),
      custom: changed('requests') || changed('block_s'),
      tip: own && l?.custom ? t('fire.projectBlockEffect') : t('fire.globalBlockEffect'),
    },
  ]
  return (
    <Panel className="overflow-hidden">
      <div className="grid sm:grid-cols-3">
        {tiles.map((tile) => (
          <div key={tile.key} className="flex items-center gap-4 border-b px-5 py-4 last:border-0 sm:border-r sm:border-b-0 sm:last:border-r-0">
            <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', tile.tone === 'success' ? 'bg-success-soft text-success' : tile.tone === 'warning' ? 'bg-warning-soft text-warning' : 'bg-muted text-muted-foreground')}>
              <tile.icon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2">
                <span className={cn('display text-2xl leading-none', tile.tone === 'success' ? 'text-success' : tile.tone === 'warning' ? 'text-warning' : 'text-foreground')}>{tile.figure}</span>
                {tile.custom && <Tag className="h-5 px-1.5 text-2xs">{t('fire.custom')}</Tag>}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{tile.label}</p>
            </div>
            <InfoTip>{tile.tip}</InfoTip>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t bg-muted/30 px-5 py-2.5">
        <p className="text-xs text-muted-foreground">{limitsWords(l, t)}</p>
        <div className="flex flex-wrap items-center gap-2">
          {own && role === 'Owner' && (
            <Button size="sm" variant="ghost" onClick={() => setEditing('install')}>
              {say(t('fire.installLimits'), t('fire.serverLimits'))}
            </Button>
          )}
          {own ? (
            changesProjects(role) ? (
              <Button size="sm" variant="outline" onClick={() => setEditing('project')}>
                <SlidersHorizontal />
                {t('fire.editLimits')}
              </Button>
            ) : (
              role && <p className="text-xs text-subtle">{membersOnly(role, t('fire.changingLimits'), t)}</p>
            )
          ) : role === 'Owner' ? (
            <Button size="sm" variant="outline" disabled={!editable} title={editable || !data ? undefined : t('fire.needsControlRelease')} onClick={() => setEditing('install')}>
              <SlidersHorizontal />
              {t('fire.editLimits')}
            </Button>
          ) : (
            role && <p className="text-xs text-subtle">{t('fire.limitsOwnerOnly')}</p>
          )}
        </div>
      </div>
      {editing === 'project' && l && <LimitsDialog project={project} limits={l} onClose={() => setEditing(null)} />}
      {editing === 'install' && install && <LimitsDialog project={project} limits={install} install onClose={() => setEditing(null)} />}
    </Panel>
  )
}

const OLD_DEFAULTS: ShieldLimits = { connections: 256, requests: 5_000, window_s: 10, block_s: 600, defaults: { connections: 256, requests: 5_000, block_s: 600 }, custom: false }

/** Under the limits: whose they are. */
function limitsWords(l: ShieldLimits | undefined, t: TFunction) {
  if (l?.project) return l.custom ? t('fire.projectOwnLimits') : say(t('fire.inheritedInstallLimits'), t('fire.inheritedServerLimits'))
  return l?.custom ? say(t('fire.customInstallLimits'), t('fire.customServerLimits')) : say(t('fire.defaultInstallLimits'), t('fire.defaultServerLimits'))
}

const blockText = (s: number, t: TFunction) => (s % 3600 === 0 ? t('fire.durationHours', { count: s / 3600 }) : s % 60 === 0 ? t('fire.durationMinutes', { count: s / 60 }) : t('fire.durationSeconds', { count: s }))

/**
 * Change a project's own limits (`limits.project`: up to `limits.max`; a reset gives it the
 * install's again), or with `install` the install's, or put them back to the defaults.
 */
function LimitsDialog({ project, limits, install, onClose }: { project: string; limits: ShieldLimits; install?: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [connections, setConnections] = useState(String(limits.connections))
  const [requests, setRequests] = useState(String(limits.requests))
  const [minutes, setMinutes] = useState(String(limits.block_s / 60))
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const d = limits.defaults
  const n = (v: string) => (v.trim() === '' ? NaN : Number(v))
  const values = { connections: n(connections), requests: n(requests), block_s: Math.round(n(minutes) * 60) }
  const own = !!limits.project
  // A project's own limits go up to the most a project may set (`limits.max`).
  const ranges = { ...SHIELD_RANGES, ...(limits.max ? { connections: [SHIELD_RANGES.connections[0], limits.max.connections] as const, requests: [SHIELD_RANGES.requests[0], limits.max.requests] as const } : {}) }
  const bad = (Object.keys(values) as (keyof typeof values)[]).find((k) => !Number.isInteger(values[k]) || values[k] < ranges[k][0] || values[k] > ranges[k][1])
  const lowered = values.connections < limits.connections || values.requests < limits.requests

  const save = async (reset: boolean) => {
    setBusy(reset ? 'reset' : 'save')
    setRefusal(null)
    try {
      const r = await askFirewall<{ limits: ShieldLimits }>(project, reset ? { op: 'limits', reset: true } : { op: 'limits', reset: true, ...values }, install)
      // The install's answer is the install's view: the project's is asked again.
      if (!install) client.setQueryData(q.firewallMitigations(project).queryKey, (old: (Mitigations & { now: number }) | undefined) => (old ? { ...old, limits: r.limits } : old))
      void client.invalidateQueries({ queryKey: q.firewallMitigations(project).queryKey })
      toast.success(reset ? (own ? say(t('fire.resetToInstallLimits'), t('fire.resetToServerLimits')) : t('fire.limitsReset')) : t('fire.limitsSaved'), { description: say(t('fire.allRoutersOneSecond'), t('fire.inForceNow')) })
      onClose()
    } catch (e) {
      setRefusal(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  const field = (label: string, value: string, set: (v: string) => void, unit: string, def: string, range: string) => (
    <label className="grid gap-1.5">
      <span className="flex items-baseline justify-between gap-3 text-sm font-medium">
        {label}
        <span className="text-xs font-normal text-subtle">
          {t(own ? say('fire.installDefaultNumber', 'fire.serverDefaultNumber') : 'fire.defaultNumber', { value: def })}
        </span>
      </span>
      <span className="flex items-center gap-2">
        <Input value={value} onChange={(e) => (set(e.target.value), setRefusal(null))} inputMode="numeric" className="tnum w-36" />
        <span className="text-sm text-muted-foreground">{unit}</span>
      </span>
      <span className="text-xs text-subtle">{range}</span>
    </label>
  )

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{own ? t('fire.projectDdosLimits') : t('fire.ddosLimits')}</DialogTitle>
          <DialogDescription>{own ? t('fire.projectLimitDialogHint') : say(t('fire.installLimitDialogHint'), t('fire.serverLimitDialogHint'))}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          {field(t('fire.openConnections'), connections, setConnections, t('fire.perAddress'), num(d.connections), t('fire.numberRange', { min: num(ranges.connections[0]), max: num(ranges.connections[1]) }))}
          {field(t('fire.requests'), requests, setRequests, t('fire.perAddressPerTenSeconds'), num(d.requests), t('fire.numberRange', { min: num(ranges.requests[0]), max: num(ranges.requests[1]) }))}
          {field(t('fire.thenBlockedFor'), minutes, setMinutes, t('fire.minutes'), String(d.block_s / 60), t('fire.minutesRange'))}
        </div>
        {lowered && !bad && (
          <p className="flex gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs">
            <CircleAlert className="mt-px size-3.5 shrink-0 text-warning" />
            {t('fire.lowLimitsWarning')}
          </p>
        )}
        {refusal && <p className="text-xs text-error">{firewallError(refusal, i18n.language)}</p>}
        <DialogFooter className="gap-2">
          {limits.custom && (
            <Button variant="ghost" className="sm:mr-auto" disabled={!!busy} onClick={() => void save(true)}>
              {busy === 'reset' && <Loader2 className="animate-spin" />}
              {own ? say(t('fire.useInstallLimits'), t('fire.useServerLimits')) : t('fire.resetDefaults')}
            </Button>
          )}
          <Button variant="outline" onClick={onClose} disabled={!!busy}>
            {t('fire.cancel')}
          </Button>
          <Button disabled={!!busy || !!bad} onClick={() => void save(false)}>
            {busy === 'save' && <Loader2 className="animate-spin" />}
            {t('fire.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Episodes({ episodes, error, now }: { episodes?: { time: number; region: string; router: string; refused: number; blocks: number; addresses: number }[]; error: unknown; now: number }) {
  const { t, i18n } = useTranslation()
  return (
    <Panel className="flex h-full min-w-0 flex-col overflow-hidden">
      <Heading title={t('fire.attackAlerts')} tip={say(t('fire.routerAlertHint'), t('fire.serverAlertHint'))} />
      {error ? (
        <Unavailable error={error} compact />
      ) : !episodes ? (
        <div className="grid gap-3 p-5">
          <Bone className="w-2/3" />
          <Bone className="w-1/2" />
        </div>
      ) : episodes.length === 0 ? (
        <EmptyState icon={BellOff}>{t('fire.noAlerts')}</EmptyState>
      ) : (
        <ol className="divide-y">
          {episodes.slice(0, 8).map((e) => (
            <li key={`${e.time}-${e.router}`} className="flex items-start gap-3 px-5 py-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-error-soft text-error">
                <Siren className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                  <span className="tnum font-medium">
                    {dateTime(e.time, i18n.language)}
                  </span>
                  <span className="text-xs text-subtle">{ago(e.time, now, i18n.language)}</span>
                </p>
                <p className="tnum text-xs text-muted-foreground">
                  {t('fire.episodeCounts', { refused: compact(e.refused), count: e.addresses })}
                  {e.blocks ? t('fire.episodeBlockedSuffix', { count: num(e.blocks) }) : ''} · {e.region}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  )
}

/* ── system bypasses ─────────────────────────────────────────── */

function SystemBypasses({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const { data, isError, error } = useAttackMode(project)
  const summary = useQuery(q.project(project))
  const client = useQueryClient()
  const role = useRole()
  const may = changesProjects(role)
  const now = useNow(data?.now ?? 0, 60_000)
  const [source, setSource] = useState('')
  const [scope, setScope] = useState<'all' | 'one'>('all')
  const [domain, setDomain] = useState('')
  const [note, setNote] = useState('')
  const [adding, setAdding] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [removing, setRemoving] = useState<SystemBypass | null>(null)

  // The project's own hosts, to choose from: its custom domains and its name on the install's domain.
  const hosts = (() => {
    const out = new Set(summary.data?.project.domains ?? [])
    const url = summary.data?.deployments.find((d) => d.current)?.url ?? summary.data?.deployments[0]?.url
    const base = url?.replace(/^https?:\/\//, '').split('/')[0].split('.').slice(1).join('.')
    if (base) out.add(`${project}.${base}`)
    return [...out]
  })()

  const save = (m: Mitigations) => client.setQueryData(q.firewallMitigations(project).queryKey, { ...m, now: Date.now() })
  const add = async () => {
    setAdding(true)
    setRefusal(null)
    try {
      save(await askFirewall<Mitigations>(project, { op: 'system_bypass_add', source_ip: source.trim(), domain: scope === 'all' ? '*' : domain.trim(), note: note.trim() }))
      toast.success(t('fire.bypassAdded', { address: source.trim() }), { description: t('fire.bypassAddedHint') })
      setSource('')
      setDomain('')
      setNote('')
    } catch (e) {
      setRefusal(e instanceof Error ? e.message : String(e))
    } finally {
      setAdding(false)
    }
  }

  const list = data?.system_bypass ?? []
  return (
    <Panel className="mt-6 overflow-hidden">
      <Heading
        title={t('fire.systemBypasses')}
        tip="Addresses the limits above never block on this project: a partner’s servers, your own load tests, an uptime monitor. They apply at once. Your own rules and IP blocks still apply to them."
      />
      {isError ? (
        <Unavailable error={error} compact />
      ) : !data ? (
        <div className="grid gap-3 p-5">
          <Bone className="w-1/2" />
          <Bone className="w-1/3" />
        </div>
      ) : list.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">{t('fire.noBypasses')}</p>
      ) : (
        <>
          <div className="hidden grid-cols-[minmax(0,180px)_minmax(0,200px)_minmax(0,1fr)_auto] gap-x-4 border-b px-5 py-2 text-xs font-medium text-muted-foreground sm:grid">
            <span>{t('fire.address')}</span>
            <span>{t('fire.host')}</span>
            <span>{t('fire.note')}</span>
            <span className="w-8" />
          </div>
          <ul className="divide-y">
            {list.map((b) => (
              <li key={b.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3 sm:grid-cols-[minmax(0,180px)_minmax(0,200px)_minmax(0,1fr)_auto]">
                <span className="truncate font-mono text-xs font-medium text-foreground">{b.source_ip}</span>
                <span className="order-last col-span-2 truncate text-xs text-muted-foreground sm:order-none sm:col-span-1 sm:text-sm">{b.domain === '*' ? t('fire.everyHost') : <span className="font-mono text-xs">{b.domain}</span>}</span>
                <span className="hidden min-w-0 sm:block">
                  <span className="block truncate text-sm">{b.note || <span className="text-subtle">{t('fire.noNote')}</span>}</span>
                  <span className="block truncate text-xs text-subtle">
                    {b.added_by ? t('fire.addedBy', { name: b.added_by }) : t('fire.added')}
                    {b.added_at ? ` ${ago(Date.parse(b.added_at), now, i18n.language)}` : ''}
                  </span>
                </span>
                <Button variant="ghost" size="icon-sm" className="text-muted-foreground hover:text-error" disabled={!may} title={may ? t('fire.remove') : undefined} aria-label={t('fire.removeBypassFor', { address: b.source_ip })} onClick={() => setRemoving(b)}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="border-t bg-muted/40 px-5 py-4">
        {may ? (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (source.trim() && (scope === 'all' || domain.trim()) && !adding) void add()
            }}
          >
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('fire.addressOrRange')}</span>
                <Input value={source} onChange={(e) => {
                    setSource(e.target.value)
                    setRefusal(null)
                  }} placeholder="203.0.113.0/24" className="w-48 font-mono text-xs md:text-xs" spellCheck={false} title={t('fire.addressOrRangeHint')} />
              </label>
              <div className="grid gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('fire.hostScope')}</span>
                <Segmented
                  label={t('fire.whichHosts')}
                  value={scope}
                  onChange={(v) => {
                    setScope(v)
                    setRefusal(null)
                  }}
                  options={[
                    { value: 'all', label: t('fire.everyHost') },
                    { value: 'one', label: t('fire.oneDomain') },
                  ]}
                />
              </div>
              {scope === 'one' && (
                <label className="grid gap-1.5">
                  <span className="text-xs font-medium text-muted-foreground">{t('nav.domain')}</span>
                  <SuggestionInput
                    value={domain}
                    suggestions={hosts}
                    aria-label={t('nav.domain')}
                    onValueChange={(host) => {
                      setDomain(host)
                      setRefusal(null)
                    }}
                    placeholder={hosts[0] ?? 'api.example.com'}
                    className="w-56 font-mono text-xs md:text-xs"
                    spellCheck={false}
                  />
                </label>
              )}
              <label className="grid min-w-40 flex-1 gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">{t('fire.note')}</span>
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('fire.partnerServersExample')} maxLength={200} />
              </label>
              <Button type="submit" variant="outline" disabled={!source.trim() || (scope === 'one' && !domain.trim()) || adding}>
                {adding ? <Loader2 className="animate-spin" /> : <Plus />}
                {t('fire.add')}
              </Button>
            </div>
            {refusal && <p className="text-xs text-error">{firewallError(refusal, i18n.language)}</p>}
          </form>
        ) : (
          role && <p className="text-xs text-muted-foreground">{membersOnly(role, t('fire.changingBypasses'), t)}</p>
        )}
      </div>
      {removing && (
        <ConfirmDialog
          title={t('fire.removeBypassFor', { address: removing.source_ip })}
          description={t('fire.removeBypassHint')}
          label={t('fire.remove')}
          busy={t('fire.removing')}
          destructive
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            try {
              save(await askFirewall<Mitigations>(project, { op: 'system_bypass_remove', id: removing.id }))
              toast.success(t('fire.bypassRemoved', { address: removing.source_ip }))
            } catch (e) {
              failed(t('fire.bypassRemoveFailed'), e, i18n.language)
              return false
            }
          }}
        />
      )}
    </Panel>
  )
}
