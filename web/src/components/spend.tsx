/*
 * Spend protection (C15): Team settings → Spend, the banner every page shows
 * while something is paused, a paused project's own notice, and the budget
 * line under Usage's figure. The routers count every cost as it's spent and pause a
 * project the moment a budget is reached (crates/router/src/budgets.rs); a
 * pause is only ever undone here, by hand, or with `forkrail spend resume`.
 * Every change goes through the control function (crates/cli/src/spend.rs).
 */

import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { Link, useHydrated } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { CirclePause, Ellipsis, Gauge, Loader2, Play, TriangleAlert, X, Zap } from 'lucide-react'
import { toast } from 'sonner'

import { askSpend, q } from '#/lib/api'
import { ago, dateTime, day, usd, usdShort, useNow } from '#/lib/format'
import { useRole } from '#/lib/roles'
import {
  DEFAULT_DOLLARS,
  FAST_SHARE,
  MAX_DOLLARS,
  type ProjectSpendState,
  type SpendOp,
  type SpendState,
  installOver,
  installSpent,
  monthPaceOf,
  nextStep,
  projectStates,
  share,
} from '#/lib/spend'
import { cn } from '#/lib/utils'
import { Panel, PanelHeader, Tag } from './common'
import { InfoTip } from './firewall-section'
import { ProjectName } from './project-name'
import { SaveButton, SettingCard } from './settings'
import { ConfirmDialog } from './staged'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from './ui/input-group'
import { Skeleton } from './ui/skeleton'
import { Switch } from './ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

/** Dollars to the cent; a cost too small for one still shows as something. */
const money = (v: number) => (v > 0 && v < 0.005 ? '<$0.01' : usd(v))

function failed(what: string, e: unknown, language: string) {
  toast.error(what, { description: localizeError(e instanceof Error ? e.message : String(e), language), duration: 15_000 })
}

/** Ask the control function, then read the settings and the month again. Resolves false if it was refused. */
function useSpendOp() {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  return async (op: SpendOp, done: string, description?: string, what = t('metrics.noChange')) => {
    try {
      await askSpend(op)
      await client.invalidateQueries({ queryKey: ['spend'] })
      toast.success(done, description ? { description } : undefined)
      return true
    } catch (e) {
      failed(what, e, i18n.language)
      return false
    }
  }
}

/** A dollar amount typed in a field: a number from 0 up, or null while it isn't one. */
function parseDollars(text: string): number | null {
  const t = text.replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null
  const v = Number(t)
  return v <= MAX_DOLLARS ? v : null
}

function DollarInput({ value, onChange, disabled, label, className }: { value: string; onChange: (v: string) => void; disabled?: boolean; label: string; className?: string }) {
  const { t } = useTranslation()
  const invalid = value !== '' && parseDollars(value) == null
  const hintId = useId()
  return (
    <div className="flex flex-col gap-1">
    <InputGroup className={cn('w-40', className)}>
      <InputGroupAddon>$</InputGroupAddon>
      <InputGroupInput
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        aria-label={label}
        aria-describedby={invalid ? hintId : undefined}
        aria-invalid={value !== '' && parseDollars(value) == null}
        disabled={disabled}
        className="display text-base tabular-nums"
        autoComplete="off"
      />
    </InputGroup>
    {invalid && <p id={hintId} className="text-xs text-error">{t('metrics.budgetAmountInvalid', { max: MAX_DOLLARS.toLocaleString() })}</p>}
    </div>
  )
}

/**
 * How far a month's spend is through a budget: the bar fills with it, marks at
 * 50 and 75% (the team hears at each) and the end, and a lighter part runs on
 * to where the month comes at its pace.
 */
function BudgetBar({ spent, budget, pace, className }: { spent: number; budget: number; pace?: number; className?: string }) {
  const { t } = useTranslation()
  const of = (v: number) => (budget > 0 ? Math.min(100, (v / budget) * 100) : v > 0 ? 100 : 0)
  const filled = of(spent)
  const ahead = pace != null ? Math.max(filled, of(pace)) : filled
  const tone = filled >= 100 ? 'bg-error' : filled >= 75 ? 'bg-warning' : 'bg-series'
  return (
    <div className={cn('relative h-2.5 overflow-hidden rounded-full bg-muted', className)} role="img" aria-label={t('metrics.budgetShare', { percent: Math.round(filled) })}>
      {ahead > filled && <span className={cn('absolute inset-y-0 left-0 opacity-25', tone)} style={{ width: `${ahead}%` }} />}
      <span className={cn('absolute inset-y-0 left-0 rounded-full', tone)} style={{ width: `${Math.max(filled, spent > 0 ? 1 : 0)}%` }} />
      {[50, 75].map((m) => (
        <span key={m} className="absolute inset-y-0 w-px bg-card/80" style={{ left: `${m}%` }} />
      ))}
    </div>
  )
}

/* ── the banner ──────────────────────────────────────────────── */

/** On a paused project's own pages, and nowhere else: why, the way back, and an ✕ that hides it
 * for this pause (a new pause shows it again). */
export function ProjectPausedNotice({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  // The browser can have the spend before the server drew this without it: only drawn once hydrated.
  const hydrated = useHydrated()
  const { data } = useQuery(q.spend())
  const state = data ? projectStates(data).find((s) => s.project === project) : undefined
  const p = state?.paused
  const key = `forkrail.spend.notice.${project}`
  const which = p ? `${p.why}|${p.at ?? ''}` : ''
  // Read after mounting: the server has no storage, and a private window may refuse it.
  const [hidden, setHidden] = useState<string | null>(null)
  useEffect(() => {
    try {
      setHidden(localStorage.getItem(key))
    } catch {
      setHidden(null)
    }
  }, [key])
  if (!hydrated || !state || !p || hidden === which) return null
  const hide = () => {
    setHidden(which)
    try {
      localStorage.setItem(key, which)
    } catch {
      // Hidden until the page is left, then.
    }
  }
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pt-4 md:px-8 md:pt-6">
      <div className="flex items-center gap-3 rounded-xl border border-error/40 bg-muted/40 px-4 py-2.5 text-sm" role="status">
        <CirclePause className="size-4 shrink-0 text-error" />
        <p className="min-w-0 flex-1">
          <span className="font-medium">{pausedLine(p, t, i18n.language)}.</span>
          <span className="text-muted-foreground">
            {' '}
            {t('metrics.pausedNoTraffic')} {state.over && t('metrics.pausedRaiseBudget')}
          </span>
        </p>
        <Link to="/settings/spend" className="shrink-0 text-sm font-medium text-foreground underline-offset-4 hover:underline">
          {state.over ? t('metrics.raiseAndResume') : t('metrics.resume')}
        </Link>
        <Button variant="ghost" size="icon-sm" aria-label={t('metrics.hideNotice')} onClick={hide}>
          <X />
        </Button>
      </div>
    </div>
  )
}

/** "Paused by hand since Nov 19, 19:07 UTC", or "Paused since …: the team budget is reached". */
export function pauseReason(why: string, t: TFunction) {
  switch (why) {
    case 'manual': return t('metrics.pauseManual')
    case 'project_budget': return t('metrics.pauseProjectBudget')
    case 'install_budget': return t('metrics.pauseTeamBudget')
    case 'guard': return t('metrics.pauseAwsBudget')
    default: return t('metrics.pauseOther', { reason: why })
  }
}

function pausedLine(p: { why: string; at: string | null }, t: TFunction, language: string) {
  const reason = pauseReason(p.why, t)
  return p.at ? t('metrics.pauseSince', { reason, date: dateTime(Date.parse(p.at), language) }) : reason
}

/** Beside a paused project's name in lists: an icon alone, its words on hover. */
export function PausedMark({ project, className }: { project: string; className?: string }) {
  const { t, i18n } = useTranslation()
  const { data } = useQuery(q.spend())
  const p = data ? projectStates(data).find((s) => s.project === project)?.paused : undefined
  if (!p) return null
  const words = pausedLine(p, t, i18n.language)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={words} tabIndex={0} className={cn('relative z-10 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-error outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', className)}>
          <CirclePause className="size-4" />
        </span>
      </TooltipTrigger>
      <TooltipContent>{words}</TooltipContent>
    </Tooltip>
  )
}

/* ── Usage's budget line ─────────────────────────────────────── */

/**
 * Under Usage's figure: how much of the team budget the month has used, by the
 * routers' own count (what pauses), and the way to the setting. Nothing while
 * the month can't be read.
 */
export function UsageBudget() {
  const { t } = useTranslation()
  const { data } = useQuery(q.spend())
  if (!data) return <Skeleton className="mt-2.5 h-4 w-44" />
  if (!data.spent.read) return null
  const budget = data.view.install_dollars
  const link = 'font-medium text-foreground underline-offset-4 hover:underline'
  if (budget == null)
    return (
      <p className="mt-2 text-xs text-muted-foreground">
        {t('metrics.noTeamBudget')}{' '}
        <Link to="/settings/spend" className={link}>
          {t('metrics.setBudget')}
        </Link>
      </p>
    )
  const spent = installSpent(data.spent)
  return (
    <div className="mt-2.5 max-w-56">
      <p className="text-xs whitespace-nowrap text-muted-foreground">
        {t('metrics.teamPercentSpent', { percent: share(spent, budget) })}{' '}
        <Link to="/settings/spend" className={link}>
          {t('metrics.teamBudgetAmount', { amount: usdShort(budget) })}
        </Link>
      </p>
      <BudgetBar spent={spent} budget={budget} className="mt-1.5 h-1" />
    </div>
  )
}

/* ── Team settings → Spend ───────────────────────────────────── */

export function SpendSettings() {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.spend())
  return (
    <div className="flex flex-col gap-6">
      {!data.spent.read && (
        <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <span>
            <span className="font-medium">{t('metrics.spendReadFailed')}</span>
            <span className="text-muted-foreground">{data.spent.error ? ' · ' + localizeError(data.spent.error, i18n.language) : ''}{' '} {t('metrics.spendRoutersContinue')}</span>
          </span>
        </p>
      )}
      <InstallBudgetCard data={data} />
      <ProjectsSpendCard data={data} />
    </div>
  )
}

function InstallBudgetCard({ data }: { data: SpendState }) {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const owner = role === 'Owner'
  const send = useSpendOp()
  const now = useNow(data.now, 60_000)
  const budget = data.view.install_dollars
  const [draft, setDraft] = useState(budget != null ? String(budget) : '')
  const [busy, setBusy] = useState(false)
  const typed = parseDollars(draft)
  const dirty = typed != null && typed !== budget
  const spent = installSpent(data.spent)
  const pace = monthPaceOf(spent, data.spent, now)
  const pct = share(spent, budget)
  const over = installOver(data)
  const exempt = data.view.projects.filter((p) => p.exempt).map((p) => p.project)

  const save = async () => {
    if (typed == null) return
    setBusy(true)
    const below = typed <= spent
    await send(
      { op: 'set_install', dollars: typed },
      t('metrics.budgetSaved', { amount: money(typed) }),
      below ? t('metrics.budgetAlreadySpent') : t('metrics.budgetSaveHint'),
      t('metrics.budgetFailed'),
    )
    setBusy(false)
  }

  return (
    <SettingCard
      title={t('metrics.teamBudget')}
      description={
        <span className="inline-flex items-center gap-1.5">
          {t('metrics.teamBudgetDesc')}
          <InfoTip label={t('metrics.teamBudgetAbout')}>
            {t('metrics.teamBudgetExplanation')}
          </InfoTip>
        </span>
      }
      hint={
        owner ? (
          data.view.install_auto ? (
            <>
              {t('metrics.budgetAutoHint', { amount: money(nextStep(budget ?? DEFAULT_DOLLARS)) })}
            </>
          ) : (
            t('metrics.budgetAlerts')
          )
        ) : (
          t('metrics.budgetOwners')
        )
      }
      action={owner ? <SaveButton dirty={dirty} busy={busy} onClick={() => void save()} /> : undefined}
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{t('metrics.spentThisMonth')}</p>
          <p className={cn('display mt-1.5 text-3xl leading-none', over && 'text-error')}>
            {budget == null ? (data.spent.read ? money(spent) : '–') : t('usage.used', { used: data.spent.read ? money(spent) : '–', total: money(budget) })}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {data.spent.read ? (
              <>
                {pct != null ? `${pct}% · ` : ''}{t('metrics.budgetPace', { amount: money(pace), date: day(data.spent.to - 1, i18n.language) })}
              </>
            ) : (
              t('metrics.unknownYet')
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.view.install_auto && <Tag tone="signal">{t('metrics.budgetDefault')}</Tag>}
          {budget == null && <Tag tone="warning">{t('metrics.budgetNoneHint')}</Tag>}
          {over && <Tag tone="error">{t('metrics.budgetReached')}</Tag>}
          {owner && <DollarInput value={draft} onChange={setDraft} disabled={busy} label={t('metrics.budgetDollarLabel')} />}
        </div>
      </div>
      {budget != null && data.spent.read && <BudgetBar spent={spent} budget={budget} pace={pace} className="mt-4" />}
      {budget != null && typed != null && dirty && typed <= spent && (
        <p className="mt-3 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs">{t('metrics.budgetSavingPauses')}</p>
      )}
      {exempt.length > 0 && (
        <p className="mt-4 text-xs text-muted-foreground">
          {t('metrics.budgetExemptList', { projects: exempt.join(', ') })}
        </p>
      )}
    </SettingCard>
  )
}

/** Projects shown at first, and added by each Load more. */
const PAGE = 10

type Dialogs =
  | { kind: 'budget'; state: ProjectSpendState }
  | { kind: 'pause'; state: ProjectSpendState }
  | { kind: 'resume'; state: ProjectSpendState }
  | { kind: 'resume-all' }
  | null

function ProjectsSpendCard({ data }: { data: SpendState }) {
  const { t } = useTranslation()
  const role = useRole()
  const owner = role === 'Owner'
  const send = useSpendOp()
  const now = useNow(data.now, 60_000)
  const [open, setOpen] = useState<Dialogs>(null)
  const [limit, setLimit] = useState(PAGE)
  const states = useMemo(() => projectStates(data), [data])
  const paused = states.filter((s) => s.paused)
  // Paused first, then those with a budget of their own, then the most spent; ten at a time.
  const order = [...states].sort(
    (a, b) => Number(!!b.paused) - Number(!!a.paused) || Number(b.budget != null) - Number(a.budget != null) || b.spent - a.spent || a.project.localeCompare(b.project),
  )
  const shown = order.slice(0, limit)
  const hidden = order.length - shown.length
  const installBudget = data.view.install_dollars

  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title={t('nav.projects')}
        description={t('metrics.projectSpendDesc')}
        actions={
          owner && paused.length > 0 ? (
            <Button size="sm" onClick={() => setOpen({ kind: 'resume-all' })}>
              <Play />
              {t('metrics.resumeAllEllipsis')}
            </Button>
          ) : undefined
        }
      />
      <div className="divide-y">
        {shown.map((s) => (
          <ProjectRow key={s.project} s={s} owner={owner} now={now} installBudget={installBudget} onOpen={setOpen} send={send} />
        ))}
        {shown.length === 0 && <p className="px-5 py-6 text-sm text-muted-foreground">{t('metrics.noSpendThisMonth')}</p>}
      </div>
      {hidden > 0 && (
        <div className="border-t px-5 py-3">
          <Button variant="ghost" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
            {t('common.more')}
            <span className="text-muted-foreground">{t('metrics.projectsLeft', { count: hidden })}</span>
          </Button>
        </div>
      )}
      {!owner && <p className="border-t bg-muted/40 px-5 py-3 text-xs text-muted-foreground">{t('metrics.budgetOwners')}</p>}
      {open?.kind === 'budget' && <BudgetDialog state={open.state} onClose={() => setOpen(null)} send={send} />}
      {open?.kind === 'pause' && (
        <ConfirmDialog
          title={t('metrics.pauseProjectTitle', { project: open.state.project })}
          description={t('metrics.pauseProjectDesc')}
          label={t('metrics.pause')}
          busy={t('metrics.pausing')}
          destructive
          onConfirm={() => send({ op: 'pause', projects: [open.state.project] }, t('metrics.projectPaused', { project: open.state.project }), t('metrics.pauseHostHint'), t('metrics.pauseFailed'))}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'resume' && (
        <ConfirmDialog
          title={t('metrics.resumeProjectTitle', { project: open.state.project })}
          description={<ResumeWords states={[open.state]} />}
          label={t('metrics.resume')}
          busy={t('metrics.resuming')}
          onConfirm={() => send({ op: 'resume', projects: [open.state.project] }, t('metrics.projectResumed', { project: open.state.project }), open.state.over ? t('metrics.resumeExceeded') : t('metrics.resumeWithinSecond'), t('metrics.resumeFailed'))}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'resume-all' && <ResumeAllDialog paused={paused} onClose={() => setOpen(null)} send={send} />}
    </Panel>
  )
}

function ProjectRow({
  s,
  owner,
  now,
  installBudget,
  onOpen,
  send,
}: {
  s: ProjectSpendState
  owner: boolean
  now: number
  installBudget: number | null
  onOpen: (d: Dialogs) => void
  send: ReturnType<typeof useSpendOp>
}) {
  const { t, i18n } = useTranslation()
  const [exempting, setExempting] = useState(false)
  const pct = share(s.spent, s.budget)
  return (
    <div
      className={cn(
        'grid items-center gap-x-4 px-5 py-3 lg:gap-x-5',
        // The same columns on every row, so the figures line up.
        owner ? 'grid-cols-[minmax(0,1fr)_6rem_2rem] sm:grid-cols-[minmax(0,1fr)_6rem_7.5rem] lg:grid-cols-[minmax(0,1fr)_9rem_6rem_7.5rem]' : 'grid-cols-[minmax(0,1fr)_6rem] lg:grid-cols-[minmax(0,1fr)_9rem_6rem]',
      )}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/projects/$project" params={{ project: s.project }} className="truncate font-medium hover:underline">
            <ProjectName id={s.project} />
          </Link>
          {s.paused && (
            <Tag tone="error">
              <CirclePause />
              {t('metrics.paused')}
            </Tag>
          )}
          {s.fast && !s.paused && (
            <Tag tone="warning" title={t('metrics.fastHint', { percent: FAST_SHARE * 100 })}>
              <Zap />
              {t('metrics.spendingFast')}
            </Tag>
          )}
          {s.exempt && <Tag tone="signal">{t('metrics.keptRunning')}</Tag>}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {s.paused ? (
            <>
              {pauseReason(s.paused.why, t)}
              {s.paused.at ? ' · ' + ago(Date.parse(s.paused.at), now, i18n.language) : ''}
              {!s.paused.recorded ? t('metrics.pauseRecording') : ''}
              {s.paused.recorded && s.over ? t('metrics.pauseStillOver') : ''}
            </>
          ) : s.budget != null ? (
            pct != null ? t('metrics.ownBudgetSpent', { amount: money(s.budget), percent: pct }) : t('metrics.ownBudget', { amount: money(s.budget) })
          ) : installBudget != null ? (
            t('metrics.teamBudget')
          ) : (
            t('metrics.noBudget')
          )}
        </p>
      </div>
      <div className="hidden lg:block">{s.budget != null && <BudgetBar spent={s.spent} budget={s.budget} />}</div>
      <div className="text-right">
        <p className="display text-base leading-none tabular-nums">{money(s.spent)}</p>
        <p className="mt-1 text-xs text-subtle">{s.hour > 0 ? t('metrics.spendLastHour', { amount: money(s.hour) }) : t('metrics.thisMonth')}</p>
      </div>
      {owner && (
      <div className="flex justify-end gap-1">
        {s.paused?.recorded && (
          <Button size="sm" variant="outline" className="hidden sm:inline-flex" onClick={() => onOpen({ kind: 'resume', state: s })}>
            {t('metrics.resume')}
          </Button>
        )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t('metrics.projectSpendSettings', { project: s.project })} disabled={exempting}>
                {exempting ? <Loader2 className="animate-spin" /> : <Ellipsis />}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={() => onOpen({ kind: 'budget', state: s })}>
                <Gauge />
                {s.budget != null ? t('metrics.changeBudget') : t('metrics.giveBudget')}
              </DropdownMenuItem>
              {s.budget != null && (
                <DropdownMenuItem onSelect={() => void send({ op: 'set_project', project: s.project, dollars: null }, t('metrics.budgetRemoved', { project: s.project }), t('metrics.budgetTeamStillApplies'), t('metrics.budgetRemoveFailed'))}>
                  {t('metrics.removeBudget')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault()
                  setExempting(true)
                  void send(
                    { op: 'exempt', project: s.project, exempt: !s.exempt },
                    s.exempt ? t('metrics.teamBudgetAppliesAgain', { project: s.project }) : t('metrics.teamBudgetExempt', { project: s.project }),
                    s.exempt ? undefined : t('metrics.ownBudgetStillApplies'),
                  ).finally(() => setExempting(false))
                }}
                className="items-start"
              >
                <Switch checked={s.exempt} className="pointer-events-none mt-0.5" tabIndex={-1} aria-hidden />
                <span className="text-sm leading-snug">{t('metrics.keepRunning')}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {s.paused?.recorded ? (
                <DropdownMenuItem onSelect={() => onOpen({ kind: 'resume', state: s })}>
                  <Play />
                  {t('metrics.resumeEllipsis')}
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="destructive" onSelect={() => onOpen({ kind: 'pause', state: s })}>
                  <CirclePause />
                  {t('metrics.pauseEllipsis')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
      </div>
      )}
    </div>
  )
}

/** What resuming does, and a warning for any that are still over a budget. */
function ResumeWords({ states }: { states: ProjectSpendState[] }) {
  const { t } = useTranslation()
  const over = states.filter((s) => s.over)
  return (
    <>
      {t('metrics.resumeDeployments')}
      {over.length > 0 && (
        <span className="mt-3 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs text-foreground">
          <TriangleAlert className="mt-px size-4 shrink-0 text-warning" />
          <span>
            {t('metrics.resumeOverList', { projects: over.map((s) => s.project).join(', '), budget: over.some((s) => s.over === 'install_budget') ? t('metrics.teamBudget') : t('metrics.projectBudget') })}
          </span>
        </span>
      )}
    </>
  )
}

function ResumeAllDialog({ paused, onClose, send }: { paused: ProjectSpendState[]; onClose: () => void; send: ReturnType<typeof useSpendOp> }) {
  const { t } = useTranslation()
  const recorded = paused.filter((s) => s.paused?.recorded)
  const [keep, setKeep] = useState<string[]>([])
  const going = recorded.filter((s) => !keep.includes(s.project))
  return (
    <ConfirmDialog
      title={t('metrics.resumePaused')}
      description={t('metrics.resumeAllDesc')}
      label={keep.length ? t('metrics.resumeCount', { count: going.length }) : t('metrics.resumeAll')}
      busy={t('metrics.resuming')}
      disabled={!going.length}
      wide
      onConfirm={() =>
        send(
          keep.length ? { op: 'resume', keep } : { op: 'resume' },
          going.length === 1 ? t('metrics.resumeOneDone', { count: going.length }) : t('metrics.resumeManyDone', { count: going.length }),
          keep.length ? t('metrics.resumeKeptCount', { count: keep.length }) : undefined,
          t('metrics.resumeNone'),
        )
      }
      onClose={onClose}
    >
      <ul className="max-h-72 divide-y overflow-y-auto rounded-xl border">
        {recorded.map((s) => {
          const kept = keep.includes(s.project)
          return (
            <li key={s.project}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className={cn('font-medium', kept && 'text-muted-foreground')}>{s.project}</span>
                  <span className="block text-xs text-muted-foreground">{pauseReason(s.paused!.why, t)}</span>
                </span>
                {s.over && !kept && <Tag tone="warning">{t('metrics.stillOverBudget')}</Tag>}
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox checked={kept} onCheckedChange={(v) => setKeep((k) => (v ? [...k, s.project] : k.filter((x) => x !== s.project)))} />
                  {t('metrics.keepPaused')}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {paused.length > recorded.length && (
        <p className="text-xs text-muted-foreground">
          {t('metrics.pausedNotRecorded', { count: paused.length - recorded.length })}
        </p>
      )}
      <ResumeWordsOnly states={going} />
    </ConfirmDialog>
  )
}

function ResumeWordsOnly({ states }: { states: ProjectSpendState[] }) {
  const { t } = useTranslation()
  const over = states.filter((s) => s.over)
  if (!over.length) return null
  return (
    <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs">
      <TriangleAlert className="mt-px size-4 shrink-0 text-warning" />
      {t('metrics.resumeOverCount', { count: over.length })}
    </p>
  )
}

function BudgetDialog({ state, onClose, send }: { state: ProjectSpendState; onClose: () => void; send: ReturnType<typeof useSpendOp> }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(state.budget != null ? String(state.budget) : '')
  const typed = parseDollars(draft)
  const below = typed != null && typed <= state.spent
  return (
    <ConfirmDialog
      title={t('metrics.projectMonthlyBudget', { project: state.project })}
      description={
        <>
          {t('metrics.projectBudgetExplain', { project: state.project, amount: money(state.spent) })}
        </>
      }
      label={t('metrics.save')}
      busy={t('metrics.saving')}
      disabled={typed == null}
      onConfirm={() =>
        send(
          { op: 'set_project', project: state.project, dollars: typed! },
          t('metrics.projectBudgetSaved', { project: state.project, amount: money(typed!) }),
          below ? t('metrics.projectBudgetBelow') : state.paused?.recorded ? t('metrics.projectStaysPaused') : undefined,
          t('metrics.budgetFailed'),
        )
      }
      onClose={onClose}
    >
      <div className="flex items-center gap-3">
        <DollarInput value={draft} onChange={setDraft} label={t('metrics.projectBudgetDollarLabel', { project: state.project })} />
        <span className="text-sm text-muted-foreground">{t('metrics.perMonth')}</span>
        <InfoTip>{t('metrics.projectBudgetAbout')}</InfoTip>
      </div>
      {below && <p className="rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs">{t('metrics.projectBudgetSavePauses', { project: state.project })}</p>}
    </ConfirmDialog>
  )
}

export function SpendSettingsPending(): ReactNode {
  return (
    <div className="flex flex-col gap-6">
      <Skeleton className="h-72 rounded-2xl" />
      <Skeleton className="h-96 rounded-2xl" />
    </div>
  )
}
