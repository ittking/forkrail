/*
 * What a project's Firewall section shares across its tabs: the tabs
 * themselves (the window chosen on one carries to the others), the window
 * picker, each action's lamp, attack mode's button and dialog, the ⓘ that
 * holds an explanation, and the hook every change goes through. The section's
 * pages are firewall-overview.tsx, -traffic.tsx, -blocked.tsx, -ddos.tsx and
 * -settings.tsx; what they read is lib/firewall.ts.
 */

import { failed } from './staged'
import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState, type ReactNode } from 'react'
import { Link, useHydrated } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { CircleAlert, Info, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'

import { askFirewall, q } from '#/lib/api'
import { ACTION_META, FW_RANGES, type FwChange, type FwRange, type FwStaged, type Mitigations, type TrafficAction, untilSeconds } from '#/lib/firewall'
import { dateTime, useNow } from '#/lib/format'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'
import type { FirewallOp } from '#/server/control'
import { Segmented, Tag } from './common'

export const FIREWALL_DESCRIPTION = 'fire.firewallDescription'

const TABS = [
  { to: '/projects/$project/firewall', label: 'nav.overview', exact: true },
  { to: '/projects/$project/firewall/traffic', label: 'fire.traffic', exact: false },
  { to: '/projects/$project/firewall/blocked', label: 'fire.blocked', exact: false },
  { to: '/projects/$project/firewall/ddos', label: 'fire.ddos', exact: false },
  { to: '/projects/$project/firewall/settings', label: 'fire.ruleSettings', exact: false },
] as const

/** The section's tabs, as links that keep the chosen window. */
export function FirewallTabs({ project, range, pending }: { project: string; range?: FwRange; pending?: number }) {
  const { t } = useTranslation()
  const hydrated = useHydrated()
  return (
    <nav aria-label={t('nav.firewall')} className="scroll-thin -mx-1 mb-7 flex gap-1 overflow-x-auto border-b px-1">
      {TABS.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          params={{ project }}
          search={range ? { range } : {}}
          activeOptions={{ exact: tab.exact, includeSearch: false }}
          className={cn(
            'relative -mb-px inline-flex h-10 shrink-0 items-center gap-1.5 rounded-t-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
            'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-signal after:opacity-0 after:transition-opacity',
            'data-[status=active]:text-foreground data-[status=active]:after:opacity-100',
          )}
        >
          {t(tab.label)}
          {tab.to === '/projects/$project/firewall/settings' && hydrated && pending ? (
            <span className="tnum inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-warning-soft px-1 text-2xs font-semibold text-warning" title={t('fire.unpublishedBadge', { count: pending })}>
              {pending}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  )
}

/** A tab's own heading: what it shows, and its controls. */
export function FirewallTabHeader({ title, description, actions }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {title && <h2 className="title text-base">{title}</h2>}
        {description && <p className={cn('max-w-xl text-sm text-muted-foreground', title && 'mt-1')}>{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function RangePicker({ value, onChange }: { value: FwRange; onChange: (r: FwRange) => void }) {
  const { t } = useTranslation()
  return (
    <Segmented
      label={t('fire.timeWindow')}
      value={value}
      onChange={onChange}
      options={(Object.keys(FW_RANGES) as FwRange[]).map((r) => ({ value: r, label: t(FW_RANGES[r].short), title: t(FW_RANGES[r].label) }))}
    />
  )
}

/** An action's lamp: a dot in its colour. */
export function Lamp({ action, className }: { action: TrafficAction; className?: string }) {
  return <span aria-hidden className={cn('inline-block size-2 shrink-0 rounded-full', className)} style={{ background: ACTION_META[action].color }} />
}

/** An action as a small label, its lamp first. */
export function ActionTag({ action, suffix, className }: { action: TrafficAction; suffix?: ReactNode; className?: string }) {
  const { t } = useTranslation()
  return (
    <Tag className={cn('gap-1.5', className)} title={t(ACTION_META[action].about)}>
      <Lamp action={action} />
      {t(ACTION_META[action].label)}
      {suffix}
    </Tag>
  )
}

/** What a rule or IP block does, as a label: its lamp, then the verb ("Deny", "Rate limit"). */
export function DoesTag({ action, label, suffix, className }: { action: TrafficAction; label: string; suffix?: ReactNode; className?: string }) {
  return (
    <Tag className={cn('gap-1.5', className)}>
      <Lamp action={action} />
      {label}
      {suffix}
    </Tag>
  )
}

/** A panel's message when its data can't be read: what's wrong, said once. */
export function Unavailable({ error, className, compact }: { error: unknown; className?: string; compact?: boolean }) {
  const { t, i18n } = useTranslation()
  return (
    <p className={cn('flex items-start gap-2 text-sm text-muted-foreground', compact ? 'px-4 py-5' : 'px-5 py-8', className)}>
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-subtle" />
      <span>
        <span className="font-medium text-foreground">{t('fire.unavailable')} </span>
        {firewallError(error, i18n.language)}
      </span>
    </p>
  )
}

/**
 * Stage changes to the firewall, then read it again. Resolves to the staged
 * version, or to null after toasting why it was refused (unless `quiet`,
 * when the caller shows the refusal itself and gets it as an error).
 */
export function useFirewallChange(project: string) {
  const { i18n } = useTranslation()
  const client = useQueryClient()
  async function ask<T>(request: FirewallOp, failure: string, opts: { quiet?: boolean } = {}): Promise<T | null> {
    try {
      const result = await askFirewall<T>(project, request)
      await client.invalidateQueries({ queryKey: ['firewall', project] })
      return result
    } catch (e) {
      if (opts.quiet) throw e
      failed(failure, e, i18n.language)
      return null
    }
  }
  return {
    ask,
    /** One or more changes, staged as one version. */
    stage: (changes: { action: string; id?: string; value?: unknown }[], failure: string, opts?: { quiet?: boolean }) => ask<FwStaged>({ op: 'change', changes }, failure, opts),
  }
}

/** Toast that a change is staged, with the way to publish it. */
export function stagedToast(t: TFunction, title: string, project: string, navigate: (o: { to: '/projects/$project/firewall/settings'; params: { project: string } }) => void) {
  toast.success(title, {
    description: t('fire.stagedNoEffect'),
    action: { label: t('fire.review'), onClick: () => navigate({ to: '/projects/$project/firewall/settings', params: { project } }) },
  })
}

/** "3 unpublished changes". */
export const pendingText = (t: TFunction, count: number) => t('fire.unpublishedChanges', { count })

/** A change in a few words: "Added rule Login attempts". */
export function changeText(c: FwChange, t: TFunction) {
  const what = c.kind === 'rule' ? t('fire.changeKindRule') : c.kind === 'ip' ? t('fire.ipBlock') : c.kind === 'list' ? t('fire.changeKindList') : c.kind === 'group' ? t('fire.changeKindGroup') : t('fire.changeKindCustomRules')
  switch (c.change) {
    case 'on':
      return t('fire.customRulesTurnedOn')
    case 'off':
      return t('fire.customRulesTurnedOff')
    case 'moved':
      return t('fire.movedRuleBetweenPositions', { name: c.label, from: c.from, to: c.to })
    default:
      return t(c.change === 'added' ? 'fire.changeAdded' : c.change === 'removed' ? 'fire.changeRemoved' : 'fire.changeChanged', {
        kind: what, name: (c.label ?? c.id ?? '').replace(/ on \*$/, t('fire.onEveryHostSuffix')),
      }).trim()
  }
}

/* ── attack mode ─────────────────────────────────────────────── */

const LENGTHS = [
  { value: '1h', label: 'fire.oneHour' },
  { value: '6h', label: 'fire.sixHours' },
  { value: '24h', label: 'fire.twentyFourHours' },
] as const
type Length = (typeof LENGTHS)[number]['value']

/** Attack mode's state: on, and until when. */
export function useAttackMode(project: string) {
  // The loader's query streams behind the page: the browser can have it before it hydrates what
  // the server drew without it.
  const hydrated = useHydrated()
  const query = useQuery(q.firewallMitigations(project))
  const now = useNow(query.data?.now ?? 0, 30_000)
  const end = untilSeconds(query.data?.attack_mode_until)
  const on = !!query.data?.attack_mode && !!end && end > now
  return { ...query, data: hydrated ? query.data : undefined, now, end: hydrated && on ? end : null, on: hydrated && on }
}

/** On the page header: attack mode's state, and the way to turn it on or off. */
export function AttackModeButton({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const { data, on, end, now } = useAttackMode(project)
  const [open, setOpen] = useState(false)
  if (!data) return null
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={cn(on && 'border-warning/40 bg-warning-soft text-warning hover:bg-warning-soft hover:text-warning')}
        onClick={() => setOpen(true)}
        title={on && end ? t('fire.onUntilDate', { time: dateTime(end, i18n.language) }) : t('fire.attackButtonHint')}
      >
        {on ? <ShieldAlert /> : <ShieldCheck />}
        {t('fire.attackMode')}
        <span className={cn('font-normal', on ? 'text-warning' : 'text-muted-foreground')}>{on && end ? t('fire.remaining', { duration: remainingTime(end, now, t) }) : t('fire.off')}</span>
      </Button>
      {open && <AttackModeDialog project={project} onClose={() => setOpen(false)} />}
    </>
  )
}

/** Turn attack mode on for a while, or off. */
export function AttackModeDialog({ project, onClose }: { project: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { data, on, end, now } = useAttackMode(project)
  const role = useRole()
  const may = changesProjects(role)
  const client = useQueryClient()
  const [length, setLength] = useState<Length>('1h')
  const [busy, setBusy] = useState<'on' | 'off' | null>(null)

  const turn = async (request: FirewallOp, which: 'on' | 'off') => {
    setBusy(which)
    try {
      const m = await askFirewall<Mitigations>(project, request)
      client.setQueryData(q.firewallMitigations(project).queryKey, { ...m, now: Date.now() })
      void client.invalidateQueries({ queryKey: ['firewall-traffic', project] })
      toast.success(m.attack_mode ? t('fire.attackModeOn') : t('fire.attackModeOff'), {
        description: m.attack_mode ? t('fire.untilDatePeriod', { time: dateTime((m.attack_mode_until ?? 0) * 1000, i18n.language) }) : undefined,
      })
      onClose()
    } catch (e) {
      failed(which === 'off' ? t('fire.attackModeOffFailed') : t('fire.attackModeOnFailed'), e, i18n.language)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {on ? <ShieldAlert className="size-5 text-warning" /> : <ShieldCheck className="size-5 text-muted-foreground" />}
            {t('fire.attackMode')}
            <Tag tone={on ? 'warning' : 'plain'} className="ml-1">
              {on ? t('fire.on') : t('fire.off')}
            </Tag>
          </DialogTitle>
          <DialogDescription>{t('fire.attackDialogHint')}</DialogDescription>
        </DialogHeader>

        {on && end && (
          <p className="rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm">
            {t(data?.changed_by ? 'fire.attackTimeChangedBy' : 'fire.attackTimeStatus', {
              time: dateTime(end, i18n.language), duration: remainingTime(end, now, t), name: data?.changed_by,
            })}
          </p>
        )}

        {may ? (
          <div className="grid gap-2">
            <p className="text-xs font-medium text-muted-foreground">{on ? t('fire.keepOnForHint') : t('fire.turnOnForHint')}</p>
            <Segmented label={t('fire.howLong')} value={length} onChange={setLength} options={LENGTHS.map((l) => ({ value: l.value, label: t(l.label) }))} className="w-full [&>*]:flex-1" />
          </div>
        ) : (
          role && <p className="text-sm text-muted-foreground">{membersOnly(role, t('fire.turningAttackMode'), t)}</p>
        )}

        <ul className="grid gap-1.5 text-xs text-muted-foreground">
          <li className="flex gap-2">
            <CircleAlert className="mt-px size-3.5 shrink-0 text-warning" />
            {t('fire.attackChallengeClients')}
          </li>
          <li className="flex gap-2">
            <ShieldCheck className="mt-px size-3.5 shrink-0 text-success" />
            {t('fire.attackExceptions')}
          </li>
        </ul>

        <DialogFooter className="gap-2">
          {on && may && (
            <Button variant="ghost" className="text-error hover:text-error sm:mr-auto" disabled={!!busy} onClick={() => void turn({ op: 'attack_mode', off: true }, 'off')}>
              {busy === 'off' && <Loader2 className="animate-spin" />}
              {t('fire.turnOff')}
            </Button>
          )}
          <Button variant="outline" onClick={onClose} disabled={!!busy}>
            {may ? t('fire.cancel') : t('fire.close')}
          </Button>
          {may && (
            <Button disabled={!!busy || !data} onClick={() => void turn({ op: 'attack_mode', duration: length }, 'on')}>
              {busy === 'on' && <Loader2 className="animate-spin" />}
              {on ? t('fire.keepOnFor', { duration: t(LENGTHS.find((l) => l.value === length)!.label) }) : t('fire.turnOnFor', { duration: t(LENGTHS.find((l) => l.value === length)!.label) })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A small ⓘ that says more on hover: the explanation a heading would otherwise carry. */
export function InfoTip({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  const { t } = useTranslation()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label ?? t('fire.moreAboutThis')} className={cn('inline-flex size-5 shrink-0 items-center justify-center rounded-full text-subtle transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', className)}>
          <Info className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="block max-w-72 text-left leading-relaxed">{children}</TooltipContent>
    </Tooltip>
  )
}


export function firewallError(error: unknown, language: string) {
  return localizeError(error instanceof Error ? error.message : String(error), language)
}



export function remainingTime(end: number, now: number, t: TFunction) {
  const seconds = Math.max(0, Math.round((end - now) / 1000))
  if (seconds < 60) return t('fire.durationSeconds', { count: seconds })
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t('fire.durationMinutes', { count: minutes })
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const first = days ? t('fire.durationDays', { count: days }) : t('fire.durationHours', { count: hours })
  const rest = days ? hours % 24 : minutes % 60
  if (!rest) return first
  const second = t(days ? 'fire.durationHours' : 'fire.durationMinutes', { count: rest })
  return t('fire.durationParts', { first, second })
}
