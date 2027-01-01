/*
 * One schedule: what it runs and when, its last week in figures and in a chart
 * (drag across it to narrow the runs), and its runs, each a link to its
 * request in the logs. Run now and its switch, as on the list.
 */

import { Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { localizeError } from '#/i18n/errors'
import { Link } from '@tanstack/react-router'
import { keepPreviousData, useInfiniteQuery, useSuspenseQuery } from '#/lib/react-query'
import { ArrowLeft, ChevronRight, CircleAlert, Loader2, Logs, Play, X } from 'lucide-react'

import { q, type LogWindow } from '#/lib/api'
import type { ScheduleItem, ScheduleRun } from '#/lib/data/types'
import { ago, clock, dateTime, day, hourMin, ms, num, rate, useNow } from '#/lib/format'
import { changesProjects, useRole } from '#/lib/roles'
import { PENDING_POLL_MS, settle, usePending } from '#/lib/schedule-runs'
import { DETAIL_DAYS, runFailed, runSkipped, type RunKind, type RunResult } from '#/lib/schedules'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { Switch } from '#/components/ui/switch'
import { Legend, Timeline, type Series } from './charts'
import { Copyable, Detail, PageHeader, Panel, PanelHeader, Segmented, Stat, Tag } from './common'
import { RunOutcome, RunStrip, ScheduleDescription, ScheduleLabel, ScheduleMark, ScheduleTags, logsOf, scheduleUntil, scheduleZoneTime, useLocalTime, useScheduleActions } from './schedules-view'
import { Bone, ChartSkeleton, PanelSkeleton, StatsSkeleton } from './skeletons'

const DAY = 86_400_000

const zhDay = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', timeZone: 'UTC' })

export function ScheduleDetail({ project, schedule }: { project: string; schedule: string }) {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.schedules(project))
  const list = data.list
  const item = list.schedules.find((s) => s.key === schedule || s.name === schedule)
  const now = useNow(data.now, 5_000)
  const role = useRole()
  const may = changesProjects(role)
  const key = item?.key ?? schedule
  const pending = usePending(project, key)
  const actions = useScheduleActions(project)
  const [sel, setSel] = useState<LogWindow | null>(null)
  const busy = actions.busy === key || actions.busy === '*'
  const switchWhy = !may ? undefined : list.disabled ? t('workflow.enableAllDetailHint') : item?.active ? t('workflow.turnOff') : t('workflow.turnOn')

  return (
    <>
      <Link to="/projects/$project/schedules" params={{ project }} className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" />
        {t('nav.schedules')}
      </Link>
      <PageHeader
        title={
          <span className="flex min-w-0 items-center gap-3">
            {item && <ScheduleMark item={item} />}
            <span className="min-w-0 break-all">{item ? <ScheduleLabel item={item} className={cn(item.kind === 'cron' && 'text-2xl')} /> : <span className="font-mono text-2xl">{schedule}</span>}</span>
          </span>
        }
        description={
          item ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="font-mono text-xs">
                <span className="font-medium text-foreground">{item.method}</span> {item.path}
              </span>
              <span aria-hidden>·</span>
              <span><ScheduleDescription item={item} /></span>
              {item.description !== item.expression && <code className="rounded-md bg-muted px-1.5 py-px font-mono text-2xs text-foreground">{item.expression}</code>}
              <ScheduleTags item={item} running={pending.length > 0} disabledAll={list.disabled} />
            </span>
          ) : (
            t('workflow.scheduleGone')
          )
        }
        actions={
          item && (
            <>
              <Button variant="outline" asChild>
                <Link {...logsOf(project, key)}>
                  <Logs />
                  {t('workflow.viewLogs')}
                </Link>
              </Button>
              {may && (
                <Button variant="outline" disabled={busy || pending.length > 0} onClick={() => actions.run(item)}>
                  {actions.busy === key || pending.length > 0 ? <Loader2 className="animate-spin" /> : <Play />}
                  {pending.length > 0 ? t('workflow.runningBusy') : t('workflow.runNow')}
                </Button>
              )}
              <label title={switchWhy} className={cn('inline-flex h-9 items-center gap-2 rounded-full border border-input bg-card px-3 text-sm', (!may || list.disabled) && 'text-muted-foreground')}>
                <Switch checked={item.active} disabled={!may || list.disabled || busy} onCheckedChange={(on) => void actions.turn(item, on)} />
                {item.active ? t('workflow.on') : t('workflow.off')}
              </label>
            </>
          )
        }
      />
      {!may && role && item && <p className="-mt-4 mb-6 max-w-2xl text-xs text-muted-foreground">{t('workflow.schedulePermission', { role: t(role === 'Developer' ? 'workflow.roleDeveloper' : 'workflow.roleViewer') })}</p>}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-4">
          <Suspense fallback={<WeekSkeleton />}>
            <Week project={project} schedule={key} sel={sel} onSelect={setSel} fast={pending.length > 0} />
          </Suspense>
          <Runs project={project} schedule={key} sel={sel} onClearSel={() => setSel(null)} fast={pending.length > 0} />
        </div>
        {item && <About item={item} now={now} production={list.production} project={project} />}
      </div>
    </>
  )
}

/* ── the week ────────────────────────────────────────────────── */

function WeekSkeleton() {
  return (
    <Panel>
      <div className="p-5">
        <StatsSkeleton />
      </div>
      <div className="border-t px-5 pt-4 pb-3">
        <ChartSkeleton height={104} bars={28} />
      </div>
    </Panel>
  )
}

function Week({ project, schedule, sel, onSelect, fast }: { project: string; schedule: string; sel: LogWindow | null; onSelect: (w: LogWindow | null) => void; fast: boolean }) {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery({ ...q.scheduleDetail(project, schedule), refetchInterval: fast ? PENDING_POLL_MS : 30_000 })
  const series: Series[] = [
    { key: 'ok', label: t('workflow.succeeded'), color: 'var(--series)' },
    { key: 'client', label: '4xx', color: 'var(--warning)' },
    { key: 'server', label: t('workflow.serverErrorOrNoAnswer'), color: 'var(--error)' },
  ]
  const formatDay = i18n.language === 'zh-CN' ? (time: number) => zhDay.format(time) : day
  const s = data.stats
  const errPct = s.runs ? (s.failed / s.runs) * 100 : 0
  return (
    <Panel>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 p-5 sm:grid-cols-4">
        <Stat label={t('workflow.runsDays', { days: DETAIL_DAYS })} value={num(s.runs)} sub={s.manual ? t('workflow.manualRunCount', { runs: num(s.manual) }) : t('workflow.allOnSchedule')} />
        <Stat label={t('workflow.errorRate')} tone={s.failed ? 'error' : undefined} value={rate(errPct)} sub={s.failed ? t('workflow.failedRunCount', { runs: num(s.failed) }) : t('workflow.noneFailed')} />
        <Stat label={t('workflow.averageDuration')} value={s.avgMs != null ? ms(s.avgMs) : '—'} sub={s.p95Ms != null ? `p95 ${ms(s.p95Ms)}` : t('workflow.noRuns')} />
        <Stat label={t('workflow.averageDelay')} value={s.avgDelayMs != null ? ms(s.avgDelayMs) : '—'} sub={t('workflow.startDelayHint')} />
      </div>
      <div className="border-t px-5 pt-3 pb-2">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{sel ? t('workflow.selectedUtcRange', { fromDay: formatDay(sel.from), fromTime: hourMin(sel.from), toDay: formatDay(sel.to), toTime: hourMin(sel.to) }) : t('workflow.chartFilterHint')}</span>
          <Legend series={series} />
        </div>
        <Timeline
          buckets={data.buckets}
          bucketMs={data.bucketMs}
          selection={sel}
          onSelect={onSelect}
          series={series}
          tick={(time) => (time % DAY === 0 ? formatDay(time) : null)}
          tip={(time) => t('workflow.bucketUtcRange', { day: formatDay(time), from: hourMin(time), to: hourMin(time + data.bucketMs) })}
        />
      </div>
    </Panel>
  )
}

/* ── the runs ────────────────────────────────────────────────── */

function Runs({ project, schedule, sel, onClearSel, fast }: { project: string; schedule: string; sel: LogWindow | null; onClearSel: () => void; fast: boolean }) {
  const { t, i18n } = useTranslation()
  const kinds: { value: RunKind; label: string }[] = [
    { value: 'all', label: t('workflow.all') },
    { value: 'scheduled', label: t('workflow.scheduled') },
    { value: 'manual', label: t('workflow.runNow') },
  ]
  const results: { value: RunResult; label: string }[] = [
    { value: 'all', label: t('workflow.anyResult') },
    { value: 'succeeded', label: t('workflow.succeeded') },
    { value: 'failed', label: t('workflow.failed') },
  ]
  const formatDay = i18n.language === 'zh-CN' ? (time: number) => zhDay.format(time) : day
  const [kind, setKind] = useState<RunKind>('all')
  const [result, setResult] = useState<RunResult>('all')
  const runs = useInfiniteQuery({ ...q.scheduleRuns(project, schedule, kind, result, sel), placeholderData: keepPreviousData, refetchInterval: fast ? PENDING_POLL_MS : 30_000, refetchIntervalInBackground: false })
  const rows = runs.data?.pages.flatMap((p) => p.runs) ?? []
  const now = useNow(runs.data?.pages[0]?.now ?? 0, 5_000)
  useEffect(() => {
    if (rows.length) settle(rows.map((r) => r.run))
  }, [rows])
  const filtering = kind !== 'all' || result !== 'all' || !!sel
  return (
    <Panel className="overflow-hidden">
      <PanelHeader
        title={t('workflow.runs')}
        description={sel ? t('workflow.selectedChartWindow') : t('workflow.runsHint', { days: DETAIL_DAYS })}
        actions={runs.isFetching && runs.data ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : undefined}
      />
      <div className="flex flex-wrap items-center gap-2 border-b px-5 py-3">
        <Segmented label={t('workflow.whichRuns')} value={kind} onChange={setKind} options={kinds} />
        <Segmented label={t('workflow.runResultFilter')} value={result} onChange={setResult} options={results} />
        {sel && (
          <button type="button" onClick={onClearSel} className="inline-flex h-9 items-center gap-1 rounded-full border border-signal-line bg-signal-soft pr-1.5 pl-3.5 text-sm text-signal-ink">
            <span className="tnum">
              {t('workflow.selectedTimeRange', { day: formatDay(sel.from), from: hourMin(sel.from), to: hourMin(sel.to) })}
            </span>
            <span className="flex size-6 items-center justify-center rounded-full hover:bg-foreground/10" aria-label={t('workflow.clearSelectedTime')}>
              <X className="size-3.5" />
            </span>
          </button>
        )}
      </div>
      {runs.isError ? (
        <p className="flex items-center gap-2 px-5 py-8 text-sm text-error">
          <CircleAlert className="size-4" />
          {localizeError((runs.error as Error).message, i18n.language)}
        </p>
      ) : !runs.data ? (
        <RunsSkeleton />
      ) : rows.length === 0 ? (
        <div className="px-5 py-12 text-center">
          <p className="text-sm font-medium">{filtering ? t('workflow.noMatchingRuns') : t('workflow.noRunsWeek')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{filtering ? t('workflow.chooseOtherRuns') : t('workflow.runsAppearHint')}</p>
        </div>
      ) : (
        <>
          <div className="hidden grid-cols-[minmax(0,1.3fr)_110px_minmax(0,1fr)_88px_88px_20px] gap-x-4 border-b px-5 py-2 text-xs font-medium text-muted-foreground md:grid">
            <span>{t('workflow.startedUtc')}</span>
            <span>{t('workflow.run')}</span>
            <span>{t('workflow.result')}</span>
            <span className="text-right">{t('workflow.duration')}</span>
            <span className="text-right" title={t('workflow.routerDelayHint')}>
              {t('workflow.delay')}
            </span>
            <span />
          </div>
          <ol>
            {rows.map((r) => (
              <RunRow key={r.id} project={project} run={r} now={now} />
            ))}
          </ol>
          {runs.hasNextPage && (
            <div className="flex justify-center border-t p-3">
              <Button size="sm" variant="outline" disabled={runs.isFetchingNextPage} onClick={() => void runs.fetchNextPage()}>
                {runs.isFetchingNextPage ? t('workflow.loadingBusy') : t('common.more')}
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  )
}

function RunsSkeleton() {
  const { t } = useTranslation()
  return (
    <div aria-busy="true" aria-label={t('workflow.loading')}>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b px-5 py-3.5 last:border-0">
          <Bone className="w-36" />
          <Bone className="hidden w-16 md:block" />
          <Bone className="w-20" />
          <Bone className="ml-auto w-12" />
        </div>
      ))}
    </div>
  )
}

/** One run: when it started, what started it, how it answered, how long it took and how late it was taken. The row opens its request. */
function RunRow({ project, run, now }: { project: string; run: ScheduleRun; now: number }) {
  const { t, i18n } = useTranslation()
  const started = run.time - run.totalMs
  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto_20px] items-center gap-x-4 gap-y-1 border-b px-5 py-3 text-sm transition-colors last:border-0 hover:bg-muted/50 md:grid-cols-[minmax(0,1.3fr)_110px_minmax(0,1fr)_88px_88px_20px]">
      <span className="min-w-0">
        <Link
          to="/projects/$project/logs"
          params={{ project }}
          search={{ schedule: run.key, request: run.id, at: run.time }}
          className="tnum font-mono text-xs whitespace-nowrap after:absolute after:inset-0"
          title={dateTime(started, i18n.language)}
        >
          {t('workflow.runStartTime', { day: i18n.language === 'zh-CN' ? zhDay.format(started) : day(started), time: clock(started) })}
        </Link>
        <span className="ml-2 text-xs whitespace-nowrap text-muted-foreground">{ago(started, now, i18n.language)}</span>
        <span className="mt-1 flex items-center gap-2 text-xs md:hidden">
          {run.manual ? <Tag className="h-5 px-1.5 text-2xs">{t('workflow.runNow')}</Tag> : <span className="text-muted-foreground">{t('workflow.scheduled')}</span>}
          {run.delayMs != null && <span className="tnum text-muted-foreground">{t('workflow.takenAfter', { duration: ms(run.delayMs) })}</span>}
        </span>
      </span>
      <span className="hidden md:block">{run.manual ? <Tag>{t('workflow.runNow')}</Tag> : <span className="text-xs text-muted-foreground">{t('workflow.scheduled')}</span>}</span>
      <span className="flex min-w-0 flex-col items-end gap-0.5 text-xs md:items-start">
        <RunOutcome run={run} className="md:[&>span:last-child]:hidden" />
        {runSkipped(run) && <span className="hidden text-subtle md:inline">{run.outcome === 'schedule_expired' ? t('workflow.takenTooLate') : t('workflow.notInProduction')}</span>}
      </span>
      <span className="tnum hidden text-right text-xs md:block">{runSkipped(run) ? '—' : ms(run.totalMs)}</span>
      <span className="tnum hidden text-right text-xs text-muted-foreground md:block">{run.delayMs != null ? ms(run.delayMs) : '—'}</span>
      <ChevronRight className={cn('size-4 text-subtle', runFailed(run) && 'text-error/70')} aria-hidden />
    </li>
  )
}

/* ── beside the runs ─────────────────────────────────────────── */

/** What it is in full, and its next runs in the viewer's time and its own. */
function About({ item, now, production, project }: { item: ScheduleItem; now: number; production?: string; project: string }) {
  const { t, i18n } = useTranslation()
  const local = useLocalTime()
  const next = item.next.map((t) => Date.parse(t)).filter((t) => t > now - 30_000)
  return (
    <div className="flex flex-col gap-4">
      <Panel>
        <PanelHeader title={t('workflow.nextRuns')} description={item.active ? t('workflow.inYourTimezone') : undefined} />
        <div className="p-5">
          {!item.active ? (
            <p className="text-sm text-muted-foreground">{t('workflow.scheduleOffDetail')}</p>
          ) : next.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('workflow.noRunAheadDetail')}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {next.map((time, i) => (
                <li key={time} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    <span className={cn('block text-sm', i === 0 && 'font-medium')}>{local(time)}</span>
                    {item.timezone !== 'UTC' && (
                      <span className="block text-xs text-muted-foreground">
                        {scheduleZoneTime(time, item.timezone, i18n.language)} {item.timezone}
                      </span>
                    )}
                  </span>
                  <span className="tnum shrink-0 text-xs text-muted-foreground">{scheduleUntil(time, now, t)}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </Panel>
      <Panel>
        <PanelHeader title={t('common.details')} />
        <dl className="grid gap-4 p-5">
          <Detail label={t('workflow.key')}>
            <Copyable text={item.key} />
          </Detail>
          <Detail label={t('workflow.from')}>{item.kind === 'cron' ? t('workflow.fromCrons') : t('workflow.fromSchedules')}</Detail>
          <Detail label={t('workflow.request')}>
            <span className="font-mono text-xs">
              {item.method} {item.path}
            </span>
          </Detail>
          <Detail label={t('workflow.schedule')}>
            <span className="font-mono text-xs">{item.expression}</span>
            <span className="ml-2 text-xs text-muted-foreground">{item.timezone}</span>
          </Detail>
          {item.jitter ? <Detail label={t('workflow.jitter')}>{t('workflow.jitterDetail', { count: item.jitter })}</Detail> : null}
          {production && (
            <Detail label={t('workflow.production')}>
              <Link to="/projects/$project/deployments/$id" params={{ project, id: production }} className="font-mono text-xs hover:underline">
                {production}
              </Link>
            </Detail>
          )}
        </dl>
      </Panel>
      <Suspense fallback={null}>
        <Recent project={project} item={item} />
      </Suspense>
    </div>
  )
}

/** The last runs as the list shows them, for a glance. */
function Recent({ project, item }: { project: string; item: ScheduleItem }) {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.scheduleLast(project))
  const runs = data.runs[item.key] ?? []
  if (!runs.length) return null
  return (
    <Panel className="flex items-center justify-between gap-3 px-5 py-3.5">
      <span className="text-xs text-muted-foreground">{t('workflow.recentRunCount', { count: runs.length })}</span>
      <RunStrip runs={runs} />
    </Panel>
  )
}

/** While the page's list loads. */
export function ScheduleDetailSkeleton() {
  return (
    <>
      <Bone className="mb-5 h-4 w-24" />
      <div className="mb-7 flex items-center gap-3">
        <Bone className="size-9 rounded-xl" />
        <div className="flex flex-col gap-2">
          <Bone className="h-7 w-52" />
          <Bone className="h-3 w-72 opacity-60" />
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-4">
          <WeekSkeleton />
          <PanelSkeleton rows={6} />
        </div>
        <PanelSkeleton rows={3} />
      </div>
    </>
  )
}
