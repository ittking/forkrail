import { copyText } from '#/lib/clipboard'
/*
 * Schedules: the requests a project's production deployment gets on a
 * schedule, from `crons` and `schedules` in its config. The list comes from
 * the control function (`fetchSchedules`), each one's last runs from the logs
 * (`fetchScheduleLast`). Run now, turning one or all on and off go through
 * the control function (`schedulesOp`); a run asked for here is waited for,
 * a few seconds at a time, until its request reaches the logs.
 */

import { Suspense, useEffect, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { Trans, useTranslation } from 'react-i18next'
import { localizeError } from '#/i18n/errors'
import { resources } from '#/i18n/catalog'
import { Link, useHydrated, useNavigate } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { ArrowUpRight, CalendarClock, CirclePause, Ellipsis, Globe, KeyRound, Loader2, Logs, Pause, Play, Shuffle, Timer } from 'lucide-react'
import { toast } from 'sonner'

import { askSchedules, q } from '#/lib/api'
import type { ScheduleItem, ScheduleList, ScheduleRun } from '#/lib/data/types'
import { ago, dateTime, localTime, ms, useNow, zoneTime } from '#/lib/format'
import { changesProjects, useRole } from '#/lib/roles'
import { PENDING_POLL_MS, notePending, settle, usePending } from '#/lib/schedule-runs'
import { CRONS_EXAMPLE, runFailed, runSkipped, runTone } from '#/lib/schedules'
import type { ScheduleStarted } from '#/server/control'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { Switch } from '#/components/ui/switch'
import { Copyable, PageHeader, Panel, Stat, Tag } from './common'
import { Dot } from './status'
import { Bone, StatsSkeleton } from './skeletons'
import { ConfirmDialog, failed } from './staged'

type PageTitleKey = 'nav.workflows' | 'nav.schedules' | 'workflow.runTitle' | 'workflow.queues'

export function initialWorkflowTitle(matches: { routeId: string; loaderData?: unknown }[], key: PageTitleKey) {
  const initial = matches.find((m) => m.routeId === '__root__')?.loaderData as { locale?: string } | undefined
  const { translation } = resources[initial?.locale === 'zh-CN' ? 'zh-CN' : 'en']
  const [group, name] = key.split('.')
  return translation[group]?.[name] ?? ''
}

export function useWorkflowPageTitle(title: string) {
  useEffect(() => {
    document.title = title
  }, [title])
}

/* ── shared with a schedule's own page ───────────────────────── */

const TONE_BG = { success: 'bg-success', warning: 'bg-warning', error: 'bg-error' } as const
const TONE_TEXT = { success: 'text-success', warning: 'text-warning', error: 'text-error' } as const

/** A schedule's mark: a calendar for a named one, a timer for a cron; lit while it runs on its own. */
export function ScheduleMark({ item, className }: { item: Pick<ScheduleItem, 'kind' | 'active'>; className?: string }) {
  const Icon = item.kind === 'cron' ? Timer : CalendarClock
  return (
    <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', item.active ? 'bg-signal-soft text-signal-ink' : 'bg-muted text-muted-foreground', className)}>
      <Icon className="size-[18px]" />
    </span>
  )
}

/** The schedule's name as its config has it: a cron's path in mono. */
export function ScheduleLabel({ item, className }: { item: Pick<ScheduleItem, 'kind' | 'label'>; className?: string }) {
  return <span className={cn(item.kind === 'cron' && 'font-mono', className)}>{item.label}</span>
}

/** What the schedule is beyond its name: its time zone, its jitter, whether it's off. */
export function ScheduleTags({ item, running, disabledAll }: { item: ScheduleItem; running?: boolean; disabledAll?: boolean }) {
  const { t } = useTranslation()
  return (
    <>
      {running && (
        <Tag tone="signal">
          <Loader2 className="animate-spin" />
          {t('workflow.runningBusy')}
        </Tag>
      )}
      {!item.active && (
        <Tag title={disabledAll ? t('workflow.scheduleAllOffHint') : t('workflow.turnedOffIndividually')}>
          <CirclePause />
          {t('workflow.off')}
        </Tag>
      )}
      {item.timezone !== 'UTC' && (
        <Tag title={t('workflow.scheduleTimezoneHint')}>
          <Globe />
          {item.timezone}
        </Tag>
      )}
      {item.jitter ? (
        <Tag title={t('workflow.jitterHint', { count: item.jitter })}>
          <Shuffle />
          {t('workflow.jitterBadge', { minutes: item.jitter })}
        </Tag>
      ) : null}
    </>
  )
}

const CRON_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const weekdayList = new Intl.ListFormat('zh-CN')

export function ScheduleDescription({ item }: { item: ScheduleItem }) {
  const { t, i18n } = useTranslation()
  const { description, expression } = item
  if (i18n.language !== 'zh-CN' || description === expression) return <>{description}</>

  if (description === 'Every minute') return <>{t('workflow.cronEveryMinute')}</>
  let match = /^Every (\d+) minutes$/.exec(description)
  if (match) return <>{t('workflow.cronEveryMinutes', { count: Number(match[1]) })}</>
  match = /^Every hour at minute (\d+)$/.exec(description)
  if (match) return <>{t('workflow.cronHourly', { minute: match[1] })}</>
  match = /^Every (\d+) hours at minute (\d+)$/.exec(description)
  if (match) return <>{t('workflow.cronIntervalHours', { count: Number(match[1]), minute: match[2] })}</>

  match = /^(.+) at (\d{2}:\d{2})$/.exec(description)
  if (!match) return <>{description}</>
  const [, when, time] = match
  if (when === 'Every day') return <>{t('workflow.cronDailyAt', { time })}</>
  if (when === 'On weekdays') return <>{t('workflow.cronWeekdaysAt', { time })}</>
  if (when === 'On weekends') return <>{t('workflow.cronWeekendsAt', { time })}</>
  const monthDay = /^On day (\d+) of the month$/.exec(when)
  if (monthDay) return <>{t('workflow.cronMonthDayAt', { day: monthDay[1], time })}</>
  const days = when.slice(3).split(/, | and /)
  if (!when.startsWith('On ') || !days.every((d) => CRON_WEEKDAYS.includes(d))) return <>{description}</>
  return <>{t('workflow.cronDaysAt', { days: weekdayList.format(days.map((d) => t(`workflow.cron${d}`))), time })}</>
}

const scheduleDateOptions = { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const
const localScheduleTime = new Intl.DateTimeFormat('zh-CN', { ...scheduleDateOptions, timeZoneName: 'short' })

export function scheduleZoneTime(time: number, timezone: string, locale: string) {
  if (locale !== 'zh-CN') return zoneTime(time, timezone)
  try {
    return new Intl.DateTimeFormat('zh-CN', { ...scheduleDateOptions, timeZone: timezone }).format(time)
  } catch {
    return dateTime(time, locale)
  }
}

/** A time in the viewer's own zone after hydration, and UTC before that. */
export function useLocalTime() {
  const { i18n } = useTranslation()
  const hydrated = useHydrated()
  const locale = i18n.language
  return (time: number) => {
    if (!hydrated) return dateTime(time, locale)
    return locale === 'zh-CN' ? localScheduleTime.format(time) : localTime(time)
  }
}

/** Future times use the same rounding and units as the dashboard's relative time. */
export function scheduleUntil(time: number, now: number, t: TFunction, short = false) {
  const seconds = Math.round((time - now) / 1000)
  if (seconds <= 0) return t('workflow.nowLower')
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const span = seconds < 60 ? t('workflow.relativeSeconds', { count: seconds })
    : minutes < 60 ? t('workflow.relativeMinutes', { count: minutes })
    : hours < 24 ? (minutes % 60 ? t('workflow.relativeHoursMinutes', { hours, minutes: minutes % 60 }) : t('workflow.relativeHours', { count: hours }))
    : hours % 24 ? t('workflow.relativeDaysHours', { days, hours: hours % 24 }) : t('workflow.relativeDays', { count: days })
  return short ? span : t('workflow.until', { duration: span })
}

/** When it runs next: how long from now, and the time itself on hover, in the viewer's zone and the schedule's. */
export function NextRun({ item, now, className }: { item: ScheduleItem; now: number; className?: string }) {
  const { t, i18n } = useTranslation()
  const local = useLocalTime()
  const next = item.next.map((t) => Date.parse(t)).find((t) => t > now - 30_000)
  if (!item.active) return <span className={cn('text-muted-foreground', className)}>{t('workflow.scheduleDoesNotRun')}</span>
  if (!next) return <span className={cn('text-muted-foreground', className)}>{t('workflow.noRunAhead')}</span>
  return (
    <span className={cn('inline-flex items-center gap-1.5', className)} title={`${local(next)}${item.timezone !== 'UTC' ? ` (${scheduleZoneTime(next, item.timezone, i18n.language)} ${item.timezone})` : ''}`}>
      <span className="text-muted-foreground">{t('workflow.next')}</span>
      <span className="tnum font-medium text-foreground">{scheduleUntil(next, now, t)}</span>
    </span>
  )
}

function scheduleRunResult(run: ScheduleRun, t: TFunction) {
  if (run.outcome === 'schedule_expired') return t('workflow.tooLateToStart')
  if (run.outcome === 'schedule_gone') return t('workflow.productionNoLongerHasIt')
  if (run.status === 0) return t('workflow.noAnswer')
  return String(run.status)
}

/**
 * A schedule's last runs side by side, oldest first: each a bar in the colour
 * of its answer, as tall as it took next to the others. Run now's are fainter.
 */
export function RunStrip({ runs, className }: { runs: ScheduleRun[]; className?: string }) {
  const { t, i18n } = useTranslation()
  if (!runs.length) return null
  const longest = Math.max(1, ...runs.map((r) => r.totalMs))
  return (
    <span className={cn('inline-flex h-4 items-end gap-[3px]', className)} role="img" aria-label={t('workflow.runStrip', { count: runs.length, failed: runs.filter(runFailed).length })}>
      {runs.map((r) => (
        <span
          key={r.id}
          title={t('workflow.runStripTip', { when: dateTime(r.time, i18n.language), result: scheduleRunResult(r, t), duration: runSkipped(r) ? '' : t('workflow.runStripDuration', { duration: ms(r.totalMs) }), manual: r.manual ? t('workflow.runStripManual') : '' })}
          className={cn('w-1.5 rounded-full', TONE_BG[runTone(r)], r.manual && 'opacity-55')}
          style={{ height: `${runSkipped(r) ? 25 : 35 + (r.totalMs / longest) * 65}%` }}
        />
      ))}
    </span>
  )
}

/** One run's answer in a few characters: its lamp, its status, and (unless `short`) how long it took. */
export function RunOutcome({ run, short, className }: { run: ScheduleRun; short?: boolean; className?: string }) {
  const { t } = useTranslation()
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap', className)}>
      <Dot className={TONE_TEXT[runTone(run)]} />
      <span className={cn('tnum font-medium', runFailed(run) && TONE_TEXT[runTone(run)])}>{scheduleRunResult(run, t)}</span>
      {!short && !runSkipped(run) && <span className="tnum text-muted-foreground">{ms(run.totalMs)}</span>}
    </span>
  )
}

/**
 * Run now and turning schedules on and off, as the pages ask for them. A
 * change answers the list, which replaces the page's at once; a run is noted
 * as on its way until the logs have it.
 */
export function useScheduleActions(project: string) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [busy, setBusy] = useState<string | null>(null)

  const run = async (item: ScheduleItem) => {
    setBusy(item.key)
    try {
      const started = await askSchedules<ScheduleStarted>({ op: 'run', project, key: item.key })
      notePending({ project, key: started.key, run: started.run, at: Date.now() })
      void client.invalidateQueries({ queryKey: ['schedule-runs', project] })
      toast.success(t('workflow.runningSchedule', { name: item.label }), {
        description: t('workflow.runToastHint'),
        action: {
          label: t('workflow.viewLogs'),
          onClick: () => void navigate({ to: '/projects/$project/logs', params: { project }, search: { schedule: started.key, q: started.run, range: '30m' } }),
        },
      })
    } catch (e) {
      failed(t('workflow.scheduleRunFailed', { name: item.label }), localizeError(e instanceof Error ? e.message : String(e), i18n.language))
    } finally {
      setBusy(null)
    }
  }

  /** Turn one on or off, or with no item all of them ("Enable all" also turns each one back on). */
  const turn = async (item: ScheduleItem | null, on: boolean) => {
    setBusy(item?.key ?? '*')
    try {
      const list = await askSchedules<ScheduleList>(item ? { op: on ? 'enable' : 'disable', project, key: item.key } : { op: on ? 'enable' : 'disable', project })
      client.setQueryData(q.schedules(project).queryKey, { now: Date.now(), list })
      const message = item
        ? t(on ? 'workflow.scheduleEnabled' : 'workflow.scheduleDisabled', { name: item.label })
        : t(on ? 'workflow.schedulesEnabled' : 'workflow.allSchedulesOff')
      toast.success(message, {
        description: on ? (item ? t('workflow.scheduleOnHint') : t('workflow.schedulesOnHint')) : t('workflow.scheduleOffHint'),
      })
      return true
    } catch (e) {
      const message = item
        ? t(on ? 'workflow.scheduleEnableFailed' : 'workflow.scheduleDisableFailed', { name: item.label })
        : t(on ? 'workflow.schedulesEnableFailed' : 'workflow.schedulesDisableFailed')
      failed(message, localizeError(e instanceof Error ? e.message : String(e), i18n.language))
      return false
    } finally {
      setBusy(null)
    }
  }

  return { busy, run, turn }
}

/** Where a schedule's runs are in the logs. */
export function logsOf(project: string, key: string) {
  return { to: '/projects/$project/logs' as const, params: { project }, search: { schedule: key, range: '24h' as const } }
}

/** Settle the runs asked for here once the logs have them. */
function useSettle(runs: Record<string, ScheduleRun[]>) {
  useEffect(() => {
    settle(Object.values(runs).flatMap((list) => list.map((r) => r.run)))
  }, [runs])
}

/* ── the page ────────────────────────────────────────────────── */

export function SchedulesView({ project }: { project: string }) {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.schedules(project))
  const list = data.list
  const now = useNow(data.now, 5_000)
  const role = useRole()
  const may = changesProjects(role)
  const pending = usePending(project)
  const actions = useScheduleActions(project)
  const [confirm, setConfirm] = useState<'enable' | 'disable' | null>(null)
  const has = list.schedules.length > 0
  const offOne = list.schedules.filter((s) => !s.active).length

  return (
    <>
      <PageHeader
        title={t('nav.schedules')}
        description={
          <>
            <Trans i18nKey="workflow.schedulesDescriptionRich" components={{ code: <code className="font-mono text-xs text-foreground" /> }} />
          </>
        }
        actions={
          may &&
          has &&
          (list.disabled ? (
            <Button disabled={actions.busy === '*'} onClick={() => setConfirm('enable')}>
              {actions.busy === '*' ? <Loader2 className="animate-spin" /> : <Play />}
              {t('workflow.enableAll')}
            </Button>
          ) : (
            <Button variant="outline" disabled={actions.busy === '*'} onClick={() => setConfirm('disable')}>
              {actions.busy === '*' ? <Loader2 className="animate-spin" /> : <Pause />}
              {t('workflow.disableAll')}
            </Button>
          ))
        }
      />
      {!may && role && has && <p className="-mt-4 mb-6 max-w-2xl text-xs text-muted-foreground">{t('workflow.schedulesPermission', { role: t(role === 'Developer' ? 'workflow.roleDeveloper' : 'workflow.roleViewer') })}</p>}

      {list.disabled && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning-soft px-4 py-3">
          <CirclePause className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="text-sm text-foreground">
            <span className="font-medium">{t('workflow.allSchedulesOff')}</span> <span className="text-muted-foreground">{t('workflow.allSchedulesOffHint')}</span>
          </p>
        </div>
      )}

      {!list.production ? (
        <Empty icon={<CalendarClock className="size-5" />} title={t('workflow.noProduction')}>
          <Trans i18nKey="workflow.noScheduleDeployHint" components={{ code: <code className="font-mono text-xs text-foreground" /> }} />
        </Empty>
      ) : !has ? (
        <NoSchedules project={project} production={list.production} />
      ) : (
        <>
          <Suspense fallback={<SummarySkeleton />}>
            <Summary project={project} list={list} now={now} fast={pending.length > 0} />
          </Suspense>
          <ol className="overflow-hidden rounded-2xl bg-card shadow-card">
            {list.schedules.map((item) => (
              <ScheduleRow
                key={item.key}
                project={project}
                item={item}
                now={now}
                may={may}
                disabledAll={list.disabled}
                running={pending.some((p) => p.key === item.key)}
                fast={pending.length > 0}
                actions={actions}
              />
            ))}
          </ol>
          <Suspense fallback={null}>
            <SecretNote project={project} />
          </Suspense>
        </>
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm === 'enable' ? t('workflow.enableAllSchedules') : t('workflow.disableAllSchedules')}
          description={
            confirm === 'enable'
              ? t(offOne && !list.disabled ? 'workflow.enableIncludingIndividual' : 'workflow.enableScheduleConfirm', { project })
              : t('workflow.disableScheduleConfirm', { project })
          }
          label={confirm === 'enable' ? t('workflow.enableAll') : t('workflow.disableAll')}
          busy={confirm === 'enable' ? t('workflow.enabling') : t('workflow.disabling')}
          destructive={confirm === 'disable'}
          onClose={() => setConfirm(null)}
          onConfirm={() => actions.turn(null, confirm === 'enable')}
        />
      )}
    </>
  )
}

function Empty({ icon, title, children, footer }: { icon: ReactNode; title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-input px-6 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-signal-soft text-signal-ink">{icon}</span>
      <p className="mt-4 text-base font-semibold">{title}</p>
      <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{children}</p>
      {footer}
    </div>
  )
}

/** Production has none: what to add, and how a route can tell a run from a visitor. */
function NoSchedules({ project, production }: { project: string; production: string }) {
  const { t } = useTranslation()
  return (
    <Empty
      icon={<CalendarClock className="size-5" />}
      title={t('workflow.noProductionSchedules')}
      footer={
        <div className="mt-6 w-full max-w-md text-left">
          <div className="relative overflow-hidden rounded-xl bg-console shadow-card">
            <div className="flex items-center justify-between border-b border-console-line bg-console-bar py-1 pr-1 pl-3.5">
              <span className="text-xs text-muted-foreground">{t('workflow.projectConfig')}</span>
              <Copyable text={CRONS_EXAMPLE} display={<span className="sr-only">{t('workflow.copy')}</span>} />
            </div>
            <pre className="scroll-thin overflow-x-auto px-3.5 py-3 font-mono text-xs leading-relaxed text-foreground">{CRONS_EXAMPLE}</pre>
          </div>
          <p className="mt-3 flex items-start gap-2 text-xs text-muted-foreground">
            <KeyRound className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <Trans i18nKey="workflow.secretConfigHint" components={{ code: <code className="font-mono text-foreground" /> }} values={{ authorization: 'Authorization: Bearer <CRON_SECRET>' }} />
              {' '}<Link to="/projects/$project/environment-variables" params={{ project }} className="font-medium text-foreground underline-offset-4 hover:underline">
                {t('nav.env')}
              </Link>
            </span>
          </p>
        </div>
      }
    >
      <Trans i18nKey="workflow.addCronHint" components={{ deployment: <Link to="/projects/$project/deployments/$id" params={{ project, id: production }} className="font-mono text-xs text-foreground hover:underline" />, code: <code className="font-mono text-xs text-foreground" /> }} values={{ production }} />
    </Empty>
  )
}

/** Whether runs carry the project's secret: `CRON_SECRET` among production's env vars. */
function SecretNote({ project }: { project: string }) {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.env(project))
  const set = data.own.some((v) => v.key === 'CRON_SECRET' && v.targets.includes('production'))
  return (
    <p className="mt-4 flex items-start gap-2 px-1 text-xs text-muted-foreground">
      <KeyRound className={cn('mt-0.5 size-3.5 shrink-0', set && 'text-success')} />
      {set ? (
        <span>
          <Trans i18nKey="workflow.secretConfigured" components={{ code: <code className="font-mono text-foreground" /> }} values={{ authorization: 'Authorization: Bearer <CRON_SECRET>' }} />
        </span>
      ) : (
        <span>
          <Trans i18nKey="workflow.secretNotConfigured" components={{ code: <code className="font-mono text-foreground" />, env: <Link to="/projects/$project/environment-variables" params={{ project }} className="font-medium text-foreground underline-offset-4 hover:underline" /> }} values={{ authorization: 'Authorization: Bearer <CRON_SECRET>', env: t('nav.env') }} />
        </span>
      )}
    </p>
  )
}

/* ── the figures above the list ──────────────────────────────── */

function SummarySkeleton() {
  return (
    <Panel className="mb-4 p-5">
      <StatsSkeleton />
    </Panel>
  )
}

function Summary({ project, list, now, fast }: { project: string; list: ScheduleList; now: number; fast: boolean }) {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery({ ...q.scheduleLast(project), refetchInterval: fast ? PENDING_POLL_MS : 30_000 })
  useSettle(data.runs)
  const local = useLocalTime()
  const on = list.schedules.filter((s) => s.active).length
  const next = list.schedules
    .flatMap((s) => s.next.map((t) => ({ s, t: Date.parse(t) })))
    .filter((x) => x.t > now - 30_000)
    .sort((a, b) => a.t - b.t)[0]
  // The runs of production's schedules, newest first.
  const keys = new Set(list.schedules.map((s) => s.key))
  const runs = Object.entries(data.runs)
    .filter(([k]) => keys.has(k))
    .flatMap(([, r]) => r)
    .sort((a, b) => b.time - a.time)
  const last = runs[0]
  const lastOf = last && list.schedules.find((s) => s.key === last.key)
  const failedRecent = runs.filter(runFailed).length
  return (
    <Panel className="mb-4 grid grid-cols-2 gap-x-6 gap-y-5 p-5 sm:grid-cols-4">
      <Stat label={t('nav.schedules')} value={list.schedules.length} sub={list.disabled ? t('workflow.allOff') : on < list.schedules.length ? t('workflow.scheduleOnOffCount', { on, off: list.schedules.length - on }) : t('workflow.scheduleOnCount', { on })} />
      <Stat
        label={t('workflow.nextRun')}
        value={<span title={next ? local(next.t) : undefined}>{next ? scheduleUntil(next.t, now, t, true) : '—'}</span>}
        sub={next ? <ScheduleLabel item={next.s} className="block truncate" /> : t('workflow.noneRunsAutomatically')}
      />
      <Stat
        label={t('workflow.lastRun')}
        value={<span title={last ? dateTime(last.time, i18n.language) : undefined}>{last ? ago(last.time, now, i18n.language).replace(/ ago$/, '') : '—'}</span>}
        sub={
          last ? (
            <span className="flex min-w-0 items-center gap-2">
              <RunOutcome run={last} short />
              {lastOf && <ScheduleLabel item={lastOf} className="min-w-0 truncate" />}
            </span>
          ) : (
            t('workflow.noRunsYet')
          )
        }
      />
      <Stat
        label={t('workflow.recentFailures')}
        tone={failedRecent ? 'error' : undefined}
        value={failedRecent}
        sub={runs.length ? t('workflow.recentFailuresHint', { count: runs.length }) : t('workflow.noRunsYet')}
      />
    </Panel>
  )
}

/* ── one schedule ────────────────────────────────────────────── */

type Actions = ReturnType<typeof useScheduleActions>

function ScheduleRow({
  project,
  item,
  now,
  may,
  disabledAll,
  running,
  fast,
  actions,
}: {
  project: string
  item: ScheduleItem
  now: number
  may: boolean
  disabledAll: boolean
  running: boolean
  fast: boolean
  actions: Actions
}) {
  const { t } = useTranslation()
  const busy = actions.busy === item.key || actions.busy === '*'
  const switchWhy = !may ? undefined : disabledAll ? t('workflow.enableAllSwitchHint') : item.on ? t('workflow.turnScheduleOff', { name: item.label }) : t('workflow.turnScheduleOn', { name: item.label })
  return (
    <li className={cn('relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 border-b px-4 py-4 transition-colors last:border-0 hover:bg-muted/50 md:grid-cols-[auto_minmax(0,1fr)_auto] md:px-5')}>
      <ScheduleMark item={item} className="mt-0.5" />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/projects/$project/schedules/$schedule"
            params={{ project, schedule: item.key }}
            className={cn('min-w-0 truncate text-sm font-semibold underline-offset-4 after:absolute after:inset-0 hover:underline', !item.active && 'text-muted-foreground')}
          >
            <ScheduleLabel item={item} />
          </Link>
          <ScheduleTags item={item} running={running} disabledAll={disabledAll} />
        </div>
        <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="min-w-0 truncate font-mono">
            <span className="font-medium text-foreground">{item.method}</span>
            {item.kind === 'schedule' && ` ${item.path}`}
          </span>
          <span aria-hidden>·</span>
          <span><ScheduleDescription item={item} /></span>
          {item.description !== item.expression && <code className="rounded-md bg-muted px-1.5 py-px font-mono text-2xs text-foreground">{item.expression}</code>}
        </p>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <NextRun item={item} now={now} />
          <Suspense fallback={<Bone className="h-3 w-44" />}>
            <LastRun project={project} item={item} now={now} fast={fast} />
          </Suspense>
          <Link {...logsOf(project, item.key)} className="relative z-10 inline-flex items-center gap-1 font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            <Logs className="size-3.5" />
            {t('workflow.viewLogs')}
          </Link>
        </div>
      </div>
      <div className="relative z-10 col-span-2 flex items-center justify-end gap-2 md:col-span-1 md:self-center">
        {may && (
          <Button variant="outline" size="sm" disabled={busy || running} onClick={() => actions.run(item)}>
            {actions.busy === item.key ? <Loader2 className="animate-spin" /> : <Play />}
            {t('workflow.runNow')}
          </Button>
        )}
        <span title={switchWhy} className="inline-flex">
          <Switch checked={item.on} disabled={!may || disabledAll || busy} aria-label={switchWhy ?? (item.on ? t('workflow.on') : t('workflow.off'))} onCheckedChange={(on) => void actions.turn(item, on)} />
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t('workflow.actionsFor', { name: item.label })}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem asChild>
              <Link to="/projects/$project/schedules/$schedule" params={{ project, schedule: item.key }}>
                {t('workflow.runsAndDetails')}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link {...logsOf(project, item.key)}>
                {t('workflow.viewLogs')} <ArrowUpRight className="ml-auto" />
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => copyText(item.key, t)}>{t('workflow.copyKey')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copyText(item.path, t)}>{t('workflow.copyPath')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  )
}

function LastRun({ project, item, now, fast }: { project: string; item: ScheduleItem; now: number; fast: boolean }) {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery({ ...q.scheduleLast(project), refetchInterval: fast ? PENDING_POLL_MS : 30_000 })
  const runs = data.runs[item.key] ?? []
  const last = runs[runs.length - 1]
  if (!last) return <span className="text-muted-foreground">{t('workflow.noRunsYet')}</span>
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="inline-flex items-center gap-1.5">
        <span className="text-muted-foreground">{t('workflow.last')}</span>
        <RunOutcome run={last} />
        <span className="text-muted-foreground" title={dateTime(last.time, i18n.language)}>
          {ago(last.time, now, i18n.language)}
        </span>
        {last.manual && <Tag className="h-5 px-1.5 text-2xs">{t('workflow.runNow')}</Tag>}
      </span>
      <RunStrip runs={runs} />
    </span>
  )
}
