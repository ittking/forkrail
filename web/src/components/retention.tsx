/*
 * A project's deployment settings (Settings → Deployments): "Auto-assign custom
 * domains", how long its deployments are kept, and the deleted ones that can
 * still be restored. And the team's default retention (Team settings →
 * Deployments). Every change goes through the control function
 * (crates/cli/src/retention.rs), which decides again on the project as it is.
 */

import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { ArchiveRestore, ChevronDown, Clock, Loader2, Rocket, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { askRetention, q, saveAutoAssign } from '#/lib/api'
import type { Deployment } from '#/lib/data/types'
import { ago, dateTime, useNow } from '#/lib/format'
import {
  type Decision,
  type InstallRetention,
  type Period,
  type Policy,
  type PolicyChange,
  type ProjectRetention,
  PERIOD_CHOICES,
  RECOVERY_DAYS,
  RETENTION_STATES,
  type Trashed,
} from '#/lib/retention'
import { cantDo, changesProjects, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Switch } from '#/components/ui/switch'
import { useDeploymentActions } from './actions'
import { Tag } from './common'
import { InfoTip } from './firewall-section'
import { SaveButton, SettingCard } from './settings'

const DAY = 86_400_000

const unit = (language: string, name: string, amount: number) =>
  new Intl.NumberFormat(language, { style: 'unit', unit: name, unitDisplay: 'long' }).format(amount)

function periodLabel(p: Period, t: TFunction, language: string) {
  if (p === 'unlimited') return t('project.retention_unlimited')
  if (p % 365 === 0) return unit(language, 'year', p / 365)
  if (p % 30 === 0 && p >= 60) return unit(language, 'month', p / 30)
  if (p % 7 === 0 && p < 30) return unit(language, 'week', p / 7)
  return unit(language, 'day', p)
}

function removalReason(reason: string, t: TFunction, language: string) {
  if (reason === 'deleted') return t('project.retentionRemovedManually')
  if (reason === 'its branch was deleted') return t('project.retentionRemovedBranch')
  if (reason.startsWith('deleted by ')) return t('project.retentionRemovedBy', { name: reason.slice('deleted by '.length) })
  const policy = /^older than the policy keeps \((.*)\)$/.exec(reason)
  if (policy) {
    const details = policy[1].split(', ').map((item) => {
      const match = /^(production|preview|errored|canceled) (\d+) (day|week|month|year)s?$/.exec(item)
      if (!match) return item
      return t('project.retentionStatePeriod', {
        state: retentionState(match[1] as Decision['class'], t),
        time: unit(language, match[3], Number(match[2])),
      })
    }).join(language === 'zh-CN' ? '、' : ', ')
    return t('project.retentionRemovedPolicy', { details })
  }
  return localizeError(reason, language)
}

function retentionState(state: Decision['class'], t: TFunction) {
  switch (state) {
    case 'building': return t('status.building')
    case 'canceled': return t('status.canceled')
    case 'errored': return t('project.retention_errored')
    case 'production': return t('project.production')
    case 'preview': return t('project.preview')
  }
}

function expiresIn(iso: string, now: number, t: TFunction, language: string) {
  const days = Math.ceil((Date.parse(iso) - now) / DAY)
  if (days <= 0) return t('project.retentionNow')
  if (days === 1) return t('project.retentionTomorrow')
  const time = days < 60 ? unit(language, 'day', days) : days < 730
    ? unit(language, 'month', Math.round(days / 30))
    : unit(language, 'year', Math.round(days / 365))
  return t('project.retentionIn', { time })
}

/** The three cards of a project's Deployments section. */
export function DeploymentSettingsCards({ project }: { project: string }) {
  return (
    <>
      <AutoAssignCard project={project} />
      <RetentionCard project={project} />
      <DeletedCard project={project} />
    </>
  )
}

function failed(what: string, e: unknown, language: string) {
  toast.error(what, { description: localizeError(e instanceof Error ? e.message : String(e), language), duration: 15_000 })
}

/* ── auto-assign ─────────────────────────────────────────────── */

function AutoAssignCard({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const allowed = changesProjects(role)
  const client = useQueryClient()
  const { data } = useSuspenseQuery(q.settings(project))
  const saved = data?.project.autoAssignDomains !== false
  const [on, setOn] = useState(saved)
  const [busy, setBusy] = useState(false)
  const { data: list } = useQuery(q.deployments(project))
  const staged = (list?.deployments ?? []).filter((d) => d.staged)
  const actions = useDeploymentActions()
  const now = useNow(data?.now ?? Date.now(), 30_000)

  const save = async () => {
    setBusy(true)
    try {
      const r = await saveAutoAssign({ data: { project, on } })
      if (!r.ok) return failed(t('project.assignFailed'), r.error, i18n.language)
      client.setQueryData(q.settings(project).queryKey, (old) => (old ? { ...old, project: { ...old.project, autoAssignDomains: on } } : old))
      void client.invalidateQueries({ queryKey: ['settings', project] })
      void client.invalidateQueries({ queryKey: ['project', project] })
      toast.success(on ? t('project.assignNow') : t('project.assignWait'), {
        description: on ? t('project.assignNowHint') : t('project.assignWaitHint'),
      })
    } catch (e) {
      failed(t('project.assignFailed'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      id="auto-assign"
      title={t('project.assignTitle')}
      description={t('project.assignDesc')}
      hint={allowed ? t('project.assignHint') : t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })}
      action={allowed ? <SaveButton dirty={on !== saved} busy={busy} onClick={save} /> : undefined}
    >
      <label className="flex items-center gap-2.5 text-sm font-medium">
        <Switch checked={on} onCheckedChange={setOn} disabled={!allowed || busy} aria-label={t('project.assignTitle')} />
        {on ? t('project.assignOn') : t('project.assignOff')}
      </label>
      {staged.length > 0 && (
        <div className="mt-4 overflow-hidden rounded-xl border">
          <p className="border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground">{t('project.assignWaiting')}</p>
          {staged.slice(0, 5).map((d) => (
            <StagedRow key={d.id} d={d} now={now} onPromote={() => actions.open('promote', d)} />
          ))}
        </div>
      )}
      {actions.dialogs}
    </SettingCard>
  )
}

function StagedRow({ d, now, onPromote }: { d: Deployment; now: number; onPromote: () => void }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b px-4 py-2.5 text-sm last:border-b-0">
      <Link to="/projects/$project/deployments/$id" params={{ project: d.project, id: d.id }} className="font-mono text-xs font-medium hover:underline">
        {d.id}
      </Link>
      <Tag tone="warning" className="h-5 px-1.5">
        {t('project.staged')}
      </Tag>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{d.git?.message ?? t('project.retentionDeployed', { creator: d.creator || t('project.deployed'), when: ago(d.createdAt, now, i18n.language) })}</span>
      <span className="text-xs text-muted-foreground">{ago(d.createdAt, now, i18n.language)}</span>
      <Button size="sm" variant="outline" onClick={onPromote}>
        <Rocket />
        {t('project.promote')}
      </Button>
    </div>
  )
}

/* ── the retention policy ────────────────────────────────────── */

/** What `draft` changes of `own`: a period replaced, or null where it goes back to the default. */
function changeOf(own: Policy, draft: Policy): PolicyChange {
  const change: PolicyChange = {}
  for (const s of RETENTION_STATES) if (draft[s] !== own[s]) change[s] = draft[s] ?? null
  return change
}

const key = (p: Period | undefined) => (p === undefined ? 'default' : String(p))
const fromKey = (k: string): Period | undefined => (k === 'default' ? undefined : k === 'unlimited' ? 'unlimited' : Number(k))

/** The four periods, each a choice of Vercel's durations or what's under it. */
function PeriodSelects({ draft, under, underLabel, disabled, onChange }: { draft: Policy; under: Policy; underLabel: string; disabled: boolean; onChange: (p: Policy) => void }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {RETENTION_STATES.map((s) => {
        const value = draft[s]
        const choices = [...PERIOD_CHOICES, ...(value !== undefined && !PERIOD_CHOICES.includes(value) ? [value] : [])]
        return (
          <label key={s} className="grid gap-1.5 text-sm">
            <span className="font-medium">{t('project.retentionClassDeployments', { state: retentionState(s, t) })}</span>
            <Select value={key(value)} onValueChange={(k) => onChange({ ...draft, [s]: fromKey(k) })} disabled={disabled}>
              <SelectTrigger className="w-full" aria-label={t('project.retentionClassPeriod', { state: retentionState(s, t) })}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">
                  {underLabel} ({periodLabel(under[s] ?? 30, t, i18n.language)})
                </SelectItem>
                {choices.map((p) => (
                  <SelectItem key={String(p)} value={String(p)}>
                    {periodLabel(p, t, i18n.language)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        )
      })}
    </div>
  )
}

/** Why the rest stay, behind an ⓘ. */
function KeptAnyway() {
  const { t } = useTranslation()
  return (
    <InfoTip label={t('project.retentionKeptTip')} className="-my-1 inline-flex align-middle">
      <div className="max-w-xs space-y-1 text-left text-xs">
        <p className="font-medium">{t('project.retentionKeptAny')}</p>
        <ul className="list-disc space-y-0.5 pl-4">
          {(['production', 'newest', 'newest_production', 'newest_preview', 'rollback_target', 'branch_domain', 'custom_domain', 'active_branch', 'newest_failed', 'workflow_runs'] as const).map((e) => (
            <li key={e}>{t(`project.retentionReason_${e}`)}</li>
          ))}
        </ul>
      </div>
    </InfoTip>
  )
}

function fate(d: Decision, now: number, t: TFunction, language: string): { text: string; tone: 'plain' | 'warning' | 'error' | 'success' } {
  if (d.delete) return { text: t('project.retentionDeleteNext'), tone: 'error' }
  if (d.class === 'building') return { text: t('status.building'), tone: 'plain' }
  if (d.expired && d.kept_by?.length) return { text: t('project.retentionKeptWhy', { reason: t(`project.retentionReason_${d.kept_by[0]}`) }), tone: 'success' }
  if (!d.expires) return { text: t('project.retentionKeptUnlimited'), tone: 'plain' }
  const soon = Date.parse(d.expires) - now < 7 * DAY
  return { text: d.kept_by?.length ? t('project.retentionExpiryKept', { when: expiresIn(d.expires, now, t, language) }) : t('project.retentionExpiry', { when: expiresIn(d.expires, now, t, language) }), tone: soon && !d.kept_by?.length ? 'warning' : 'plain' }
}

/** What a policy does with each deployment, newest first. */
function DecisionsTable({ list, now }: { list: Decision[]; now: number }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="mt-3 max-h-80 overflow-y-auto rounded-xl border">
      {list.map((d) => {
        const f = fate(d, now, t, i18n.language)
        return (
          <div key={d.id} className="grid grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 border-b px-3 py-2 text-xs last:border-b-0 sm:grid-cols-[88px_96px_88px_minmax(0,1fr)]">
            <span className="font-mono font-medium">{d.id}</span>
            <span className="hidden text-muted-foreground capitalize sm:block">{retentionState(d.class, t)}</span>
            <span className="text-muted-foreground">{ago(Date.parse(d.created), now, i18n.language)}</span>
            <span className="flex min-w-0 justify-end sm:justify-start" title={d.kept_by?.map((e) => t(`project.retentionReason_${e}`)).join('; ')}>
              <Tag tone={f.tone} className="h-5 max-w-full truncate px-1.5">
                <span className="truncate">{f.text}</span>
              </Tag>
            </span>
          </div>
        )
      })}
    </div>
  )
}

function RetentionCard({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const allowed = changesProjects(role)
  const client = useQueryClient()
  const { data: view } = useSuspenseQuery(q.retention(project))
  const [draft, setDraft] = useState<Policy>(view.own)
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const now = useNow(Date.now(), 60_000)
  const change = useMemo(() => changeOf(view.own, draft), [view.own, draft])
  const dirty = Object.keys(change).length > 0
  const plan = useQuery({
    queryKey: ['retention', project, 'plan', change],
    queryFn: () => askRetention<ProjectRetention>({ op: 'plan', project, change }),
    enabled: dirty,
    staleTime: 30_000,
  })
  const shown = dirty ? plan.data : view
  const doomed = shown?.deployments.filter((d) => d.delete) ?? []
  const soon = shown?.deployments.filter((d) => !d.delete && !d.kept_by?.length && d.expires && Date.parse(d.expires) - now < 7 * DAY) ?? []

  const save = async () => {
    setBusy(true)
    try {
      await askRetention<ProjectRetention>({ op: 'set', project, change })
      await client.invalidateQueries({ queryKey: ['retention', project] })
      toast.success(t('project.retentionSaved'), { description: doomed.length ? t('project.retentionSavedDeletes', { count: doomed.length, days: RECOVERY_DAYS }) : t('project.retentionDeletesNone') })
      setConfirm(false)
    } catch (e) {
      failed(t('project.retentionFailed'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      id="retention"
      title={t('project.retentionTitle')}
      description={
        <>
          {t('project.retentionDesc', { days: RECOVERY_DAYS })} <KeptAnyway />
        </>
      }
      hint={allowed ? t('project.retentionHint') : t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })}
      action={allowed ? <SaveButton dirty={dirty && !plan.isFetching} busy={busy} onClick={() => (doomed.length ? setConfirm(true) : void save())} /> : undefined}
    >
      <PeriodSelects draft={draft} under={view.install} underLabel={t('project.retentionTeamDefault')} disabled={!allowed || busy} onChange={setDraft} />

      <div
        className={cn(
          'mt-4 rounded-xl border px-4 py-3 text-sm',
          dirty && doomed.length ? 'border-warning/30 bg-warning-soft' : dirty ? 'border-signal-line bg-signal-soft' : 'bg-muted/30',
        )}
      >
        {dirty && plan.isFetching ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('project.retentionPlanning')}
          </p>
        ) : dirty && plan.error ? (
          <p className="text-error">{localizeError((plan.error as Error).message, i18n.language)}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <p className="font-medium">
              {dirty ? (doomed.length ? t('project.retentionSavingDeletes', { count: doomed.length }) : t('project.retentionSavingNone')) : doomed.length ? t('project.retentionDue', { count: doomed.length }) : t('project.retentionNothingDue')}
            </p>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Clock className="size-3.5" />
              {t('project.retentionSoon', { count: soon.length })}
            </span>
            <span className="text-xs text-muted-foreground">{t('project.retentionKeptCount', { count: (shown?.deployments.length ?? 0) - doomed.length })}</span>
          </div>
        )}
        {shown && (
          <Collapsible open={open} onOpenChange={setOpen}>
            <CollapsibleTrigger className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
              <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
              {dirty ? (open ? t('project.retentionHidePlan') : t('project.retentionShowPlan')) : (open ? t('project.retentionHideDetails') : t('project.retentionShowDetails'))}
            </CollapsibleTrigger>
            <CollapsibleContent>
              <DecisionsTable list={shown.deployments} now={now} />
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>

      <Dialog open={confirm} onOpenChange={(v) => !v && !busy && setConfirm(false)}>
        <DialogContent className="sm:max-w-lg" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{t('project.retentionConfirm')}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {t('project.retentionConfirmDeletes', { count: doomed.length, ids: doomed.slice(0, 12).map((d) => d.id).join(', ') + (doomed.length > 12 ? '…' : '') })}
                </p>
                <p>{t('project.retentionRecovery', { days: RECOVERY_DAYS })}</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2">
            <Button variant="outline" onClick={() => setConfirm(false)} disabled={busy}>
              {t('project.cancel')}
            </Button>
            <Button variant="destructive" onClick={() => void save()} disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="animate-spin" />
                  {t('project.saving')}
                </>
              ) : (
                t('project.retentionSavePolicy')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingCard>
  )
}

/* ── recently deleted ────────────────────────────────────────── */

function DeletedCard({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const client = useQueryClient()
  const { data: view } = useSuspenseQuery(q.retention(project))
  const [restoring, setRestoring] = useState<Trashed | null>(null)
  const [busy, setBusy] = useState(false)
  const now = useNow(Date.now(), 60_000)
  const list = view.deleted.filter((t) => Date.parse(t.until) > now)

  const restore = async () => {
    if (!restoring) return
    setBusy(true)
    try {
      const r = await askRetention<{ id: string; hosts: string[] }>({ op: 'restore', id: restoring.id })
      toast.success(t('project.retentionRestored', { id: r.id }), { description: r.hosts.length ? t('project.retentionRestoredAt', { hosts: r.hosts.join(', ') }) : t('project.retentionListed') })
      setRestoring(null)
      void client.invalidateQueries({ queryKey: ['retention', project] })
      void client.invalidateQueries({ queryKey: ['deployments'] })
    } catch (e) {
      failed(t('project.retentionRestoreFailed'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      id="deleted"
      title={t('project.retentionRecentlyDeleted')}
      description={t('project.retentionDeletedDesc', { days: RECOVERY_DAYS })}
    >
      {list.length === 0 ? (
        <p className="flex items-center gap-2 rounded-xl border border-dashed px-4 py-6 text-sm text-muted-foreground">
          <Trash2 className="size-4" />
          {t('project.retentionEmpty')}
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          {list.map((tomb) => {
            const refusal = cantDo(role, 'delete', tomb)
            const until = Date.parse(tomb.until)
            const daysLeft = Math.max(1, Math.ceil((until - now) / DAY))
            const remaining = daysLeft === 1
              ? t('project.retentionUntilTomorrow')
              : t('project.retentionMoreDays', { time: unit(i18n.language, 'day', daysLeft) })
            return (
              <div key={tomb.id} className="grid gap-x-4 gap-y-1 border-b px-4 py-3 text-sm last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-medium">{tomb.id}</span>
                    <Tag className="h-5 px-1.5">{tomb.target === 'production' ? t('project.production') : t('project.preview')}</Tag>
                    <span className="truncate text-xs text-muted-foreground">{removalReason(tomb.reason, t, i18n.language)}</span>
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground" title={t('project.retentionRestoreUntil', { date: dateTime(until, i18n.language) })}>
                    {t('project.retentionDeletedWhen', { made: ago(Date.parse(tomb.created), now, i18n.language), deleted: ago(Date.parse(tomb.deleted_at), now, i18n.language) })} · {remaining}
                  </p>
                </div>
                <Button size="sm" variant="outline" className="justify-self-start sm:justify-self-end" disabled={!!refusal} title={refusal ? (role === 'Viewer' ? t('project.restoreViewer') : t('project.restoreDeveloper')) : undefined} onClick={() => setRestoring(tomb)}>
                  <ArchiveRestore />
                  {t('project.restore')}
                </Button>
              </div>
            )
          })}
        </div>
      )}

      <Dialog open={!!restoring} onOpenChange={(v) => !v && !busy && setRestoring(null)}>
        <DialogContent className="sm:max-w-lg" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{t('project.retentionRestoreTitle', { id: restoring?.id })}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>{t('project.retentionRestoreDesc')}</p>
                <p>{t('project.retentionRestoreAge')}</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2">
            <Button variant="outline" onClick={() => setRestoring(null)} disabled={busy}>
              {t('project.cancel')}
            </Button>
            <Button onClick={() => void restore()} disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="animate-spin" />
                  {t('project.restoring')}
                </>
              ) : (
                t('project.restore')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingCard>
  )
}

/* ── the team's default ──────────────────────────────────────── */

/** Team settings → Deployments: the install's default periods, an owner's to change. */
export function InstallRetentionCard() {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const owner = role === 'Owner'
  const client = useQueryClient()
  const { data: view } = useSuspenseQuery(q.installRetention())
  const [draft, setDraft] = useState<Policy>(view.default)
  const [busy, setBusy] = useState(false)
  const now = useNow(Date.now(), 60_000)
  const change = useMemo(() => changeOf(view.default, draft), [view.default, draft])
  const dirty = Object.keys(change).length > 0
  const plan = useQuery({
    queryKey: ['retention', '*', 'plan', change],
    queryFn: () => askRetention<InstallRetention>({ op: 'plan', change }),
    enabled: dirty,
    staleTime: 30_000,
  })
  const hit = (plan.data?.projects ?? []).filter((p) => p.delete.length)
  const doomed = hit.reduce((n, p) => n + p.delete.length, 0)

  const save = async () => {
    setBusy(true)
    try {
      await askRetention<InstallRetention>({ op: 'set', change })
      await client.invalidateQueries({ queryKey: ['retention'] })
      toast.success(t('project.retentionTeamSaved'), { description: doomed ? t('project.retentionTeamDue', { count: doomed }) : t('project.retentionDeletesNone') })
    } catch (e) {
      failed(t('project.retentionTeamFailed'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title={t('project.retentionTitle')}
      description={
        <>
          {t('project.retentionTeamDesc')} <KeptAnyway />
        </>
      }
      hint={
        owner
          ? view.changed_by && view.changed_at
            ? t('project.retentionChanged', { name: view.changed_by, when: ago(Date.parse(view.changed_at), now, i18n.language) })
            : t('project.retentionNotSet')
          : t('project.retentionTeamOwner')
      }
      action={owner ? <SaveButton dirty={dirty && !plan.isFetching} busy={busy} onClick={() => void save()} /> : undefined}
    >
      <PeriodSelects draft={draft} under={{}} underLabel={t('project.default')} disabled={!owner || busy} onChange={setDraft} />
      {dirty && (
        <div className={cn('mt-4 rounded-xl border px-4 py-3 text-sm', doomed ? 'border-warning/30 bg-warning-soft' : 'border-signal-line bg-signal-soft')}>
          {plan.isFetching ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t('project.retentionTeamPlanning')}
            </p>
          ) : plan.error ? (
            <p className="text-error">{localizeError((plan.error as Error).message, i18n.language)}</p>
          ) : (
            <>
              <p className="font-medium">{doomed ? t('project.retentionTeamSaving', { count: doomed, projects: hit.length }) : t('project.retentionSavingNone')}</p>
              {hit.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                  {hit.slice(0, 8).map((p) => (
                    <li key={p.project}>
                      <Link to="/projects/$project/settings" params={{ project: p.project }} search={{ section: 'deployments' }} className="font-medium text-foreground hover:underline">
                        {p.project}
                      </Link>
                      : {p.delete.length} ({p.delete.slice(0, 4).join(', ')}
                      {p.delete.length > 4 ? '…' : ''}){p.own ? t('project.retentionOwnSuffix') : ''}
                    </li>
                  ))}
                  {hit.length > 8 && <li>{t('project.retentionMoreProjects', { count: hit.length - 8 })}</li>}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </SettingCard>
  )
}

