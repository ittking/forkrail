import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
/*
 * Server health and resource use on the projects page and the Resources page.
 */

import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { keepPreviousData, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { CircleAlert, CircleCheck, CircleX, FolderOpen, Loader2 } from 'lucide-react'

import { Lines, Sparkline } from '#/components/charts'
import { Meter, Page, PageHeader, Panel, PanelHeader, SectionTitle, Segmented } from '#/components/common'
import { ProjectLogo } from '#/components/project-logo'
import { ProjectName } from '#/components/project-name'
import { Button } from '#/components/ui/button'
import { fetchCheckUp, q } from '#/lib/api'
import type { CheckUp, ServerNow, ServerProjectUse, ServerRoom } from '#/lib/data/types'
import { ago, bytes, compact, metricDuration } from '#/lib/format'
import { FILES_USAGE_PROJECT as FILES } from '#/lib/server-usage'
import { useRole } from '#/lib/roles'
import { useQuery } from '#/lib/react-query'
import { cn } from '#/lib/utils'

/** Past these the bar warns: a disk that fills up stops everything, memory and the processor only slow it. */
const tone = (share: number, warn: number, bad: number) => (share >= bad ? ('error' as const) : share >= warn ? ('warning' as const) : ('chart' as const))

function Share({ label, used, of, note, warn, bad }: { label: string; used: number; of: number; note: string; warn: number; bad: number }) {
  const share = of > 0 ? used / of : 0
  return (
    <div>
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="tnum font-medium">{Math.round(share * 100)}%</span>
      </p>
      <Meter value={used} max={of} tone={tone(share, warn, bad)} className="mt-1.5" />
      <p className="tnum mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  )
}

function CpuRing({ server }: { server: ServerNow }) {
  const { t } = useTranslation()
  const pct = Math.min(100, Math.max(0, server.cpuPct))
  const color = { chart: 'var(--series)', warning: 'var(--warning)', error: 'var(--error)' }[tone(pct / 100, 0.8, 0.95)]
  const recent = server.cpu.filter((p) => p.t > server.at - 15 * 60_000).map((p) => p.cpu)
  return (
    <div className="flex items-center gap-5 border-b pb-4">
      <div role="meter" aria-label={t('usage.cpu')} aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}
        className="relative grid size-[76px] shrink-0 place-items-center">
        <svg aria-hidden="true" viewBox="0 0 76 76" fill="none" strokeWidth={7} className="absolute inset-0 size-full -rotate-90">
          <circle cx={38} cy={38} r={34} className="stroke-muted" />
          {pct > 0 && (
            <circle cx={38} cy={38} r={34} pathLength={100} stroke={color} strokeLinecap="round"
              strokeDasharray="100 100" strokeDashoffset={100 - pct} className="motion-safe:transition-[stroke-dashoffset] motion-safe:duration-500" />
          )}
        </svg>
        <span className="tnum text-lg font-semibold tracking-tight">{Math.round(pct)}%</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-sm font-medium">{t('usage.cpu')}</span>
          <span className="text-xs text-muted-foreground">{t('usage.period')}</span>
        </div>
        {recent.length > 1 && <Sparkline values={recent} color={color} className="mt-2 h-7" />}
      </div>
    </div>
  )
}

function Shares({ s, compactCpu = false }: { s: ServerNow; compactCpu?: boolean }) {
  const { t } = useTranslation()
  return (
    <>
      {compactCpu ? <CpuRing server={s} /> : <Share label={t('usage.cpu')} used={s.cpuPct} of={100} note={t('usage.period')} warn={0.8} bad={0.95} />}
      <Share label={t('usage.memory')} used={s.memUsed} of={s.memTotal} note={t('usage.used', { used: bytes(s.memUsed), total: bytes(s.memTotal) })} warn={0.85} bad={0.95} />
      <Share label={t('usage.disk')} used={s.diskUsed} of={s.diskTotal} note={t('usage.used', { used: bytes(s.diskUsed), total: bytes(s.diskTotal) })} warn={0.75} bad={0.9} />
    </>
  )
}

/** The projects page's margin. */
export function ServerBox({ className }: { className?: string }) {
  const { t } = useTranslation()
  const { server } = useSuspenseQuery(q.serverNow()).data
  return (
    <section aria-labelledby="server-title">
      <SectionTitle
        id="server-title"
        action={
          <Link to="/infrastructure" className={className}>
            {t('common.details')}
          </Link>
        }
      >
        {t('usage.server')}
      </SectionTitle>
      <Link to="/infrastructure" className="flex flex-col gap-4 rounded-2xl bg-card p-5 shadow-card outline-none transition-shadow hover:ring-1 hover:ring-foreground/20 focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {server ? <Shares s={server} compactCpu /> : <p className="text-sm text-muted-foreground">{t('usage.empty')}</p>}
      </Link>
    </section>
  )
}

const WINDOWS = [
  { value: '1', label: 'metrics.hours24' },
  { value: '7', label: 'metrics.days7' },
  { value: '30', label: 'metrics.days30' },
] as const

export function ServerUsagePage() {
  const { t, i18n } = useTranslation()
  const [days, setDays] = useState<(typeof WINDOWS)[number]['value']>('7')
  const { server } = useSuspenseQuery(q.serverNow()).data
  const used = useQuery({ ...q.serverUsage(Number(days)), placeholderData: keepPreviousData })
  const room = useQuery(q.serverRoom())
  const role = useRole()
  const projects = used.data && withRoom(used.data.usage.projects, room.data)
  return (
    <Page>
      <PageHeader title={t('nav.infrastructure')} description={t('metrics.serverUsageDesc')} />
      <div className="flex flex-col gap-6">
        <Panel>
          <PanelHeader title={t('usage.server')} description={server ? t('metrics.serverUpLoad', { uptime: metricDuration(Math.round(server.uptimeS), i18n.language), load: server.load.map((l) => l.toFixed(2)).join(', ') }) : t('usage.empty')} />
          {server && (
            <>
              <div className="grid gap-6 px-5 pt-4 pb-5 sm:grid-cols-3">
                <Shares s={server} />
              </div>
              <div className="border-t px-4 py-4">
                <p className="px-1 pb-1 text-xs text-muted-foreground">{t('metrics.processorHour')}</p>
                <Lines
                  points={server.cpu.map((p) => ({ t: p.t, values: [p.cpu] }))}
                  series={[{ key: 'cpu', label: t('usage.cpu'), color: 'var(--series)' }]}
                  bucketMs={60_000}
                  format={(v) => `${Math.round(v)}%`}
                  height={160}
                  label={t('metrics.processorChart')}
                />
              </div>
            </>
          )}
        </Panel>
        {role === 'Owner' && <CheckUpPanel />}
        <Panel>
          <PanelHeader
            title={t('metrics.byProject')}
            description={t('metrics.serverProjectsDesc')}
            actions={<Segmented value={days} onChange={setDays} options={WINDOWS.map((w) => ({ ...w, label: t(w.label) }))} label={t('metrics.period')} />}
          />
          {projects?.length ? (
            <Projects rows={projects} room={room.data} />
          ) : (
            <p className="px-5 pb-6 text-sm text-muted-foreground">{projects ? t('metrics.noRequestsPeriod') : used.error ? t('metrics.serverLogsFailed', { error: localizeError(used.error.message, i18n.language) }) : t('metrics.addingUsage')}</p>
          )}
        </Panel>
        {server && room.data && <OnTheDisk server={server} room={room.data} />}
      </div>
    </Page>
  )
}

/* ── whether all is well ─────────────────────────────────────── */

const LEVEL = {
  fail: { icon: CircleX, tone: 'text-error', word: 'metrics.checkWrong' },
  note: { icon: CircleAlert, tone: 'text-warning', word: 'metrics.checkNote' },
  ok: { icon: CircleCheck, tone: 'text-success', word: 'metrics.checkFine' },
} as const

/** What `orbit server doctor` finds: what's wrong first, and what's fine in one line. */
function CheckUpPanel() {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const { data, error } = useQuery(q.checkUp())
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const again = async () => {
    setBusy(true)
    setFailed(null)
    try {
      client.setQueryData(q.checkUp().queryKey, await fetchCheckUp({ data: { again: true } }))
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const why = failed ?? (error ? error.message : null)
  return (
    <Panel>
      <PanelHeader
        title={t('metrics.checkup')}
        description={data ? t('metrics.checkupWhen', { when: ago(data.checkUp.at * 1000, data.now, i18n.language) }) : t('metrics.checkupDesc')}
        actions={
          <Button size="sm" variant="outline" onClick={again} disabled={busy || (!data && !why)}>
            {busy && <Loader2 className="animate-spin" />}
            {t('metrics.checkAgain')}
          </Button>
        }
      />
      {why ? <p className="px-5 pb-5 text-sm text-error">{localizeError(why, i18n.language)}</p> : data ? <Found of={data.checkUp} /> : <p className="px-5 pb-5 text-sm text-muted-foreground">{t('metrics.checking')}</p>}
    </Panel>
  )
}

function Found({ of }: { of: CheckUp }) {
  const { t, i18n } = useTranslation()
  const labels: Record<string, string> = {
    'Services': t('metrics.checkNameServices'),
    'Processor': t('metrics.checkNameProcessor'),
    'Memory': t('metrics.checkNameMemory'),
    'Disk': t('metrics.checkNameDisk'),
    'Network': t('metrics.checkNameNetwork'),
    'Certificates': t('metrics.checkNameCertificates'),
    'Backups': t('metrics.checkNameBackups'),
    'Security': t('metrics.checkNameSecurity'),
  }
  const label = (name: string) => labels[name] ?? localizeError(name, i18n.language)
  const fine = of.found.filter((f) => f.level === 'ok')
  const rest = [...of.found.filter((f) => f.level === 'fail'), ...of.found.filter((f) => f.level === 'note')]
  return (
    <ul className="divide-y border-t text-sm">
      {rest.map((f, i) => (
        <Line key={i} level={f.level}>
          <p>
            <span className="font-medium">{label(f.name)}:</span> {localizeError(f.said, i18n.language)}
          </p>
          {f.todo && <p className="mt-0.5 break-words text-muted-foreground">{localizeError(f.todo, i18n.language)}</p>}
        </Line>
      ))}
      {fine.length > 0 && (
        <Line level="ok">
          <p>
            <span className="font-medium">{rest.length ? t('metrics.checkRestFine') : t('metrics.checkAllFine')}:</span> {[...new Set(fine.map((f) => label(f.name)))].join(', ')}
          </p>
        </Line>
      )}
    </ul>
  )
}

function Line({ level, children }: { level: keyof typeof LEVEL; children: ReactNode }) {
  const { t } = useTranslation()
  const { icon: Icon, tone, word } = LEVEL[level]
  return (
    <li className="flex gap-3 px-5 py-3">
      <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} aria-label={t(word)} />
      <div className="min-w-0">{children}</div>
    </li>
  )
}

/* ── what takes the room ─────────────────────────────────────── */

/** Those that only take room, too: a project without a request in the period may hold the most. */
function withRoom(used: ServerProjectUse[], room: ServerRoom | undefined): ServerProjectUse[] {
  const seen = new Set(used.map((r) => r.project))
  const others = Object.keys(room?.projects ?? {}).filter((p) => !seen.has(p))
  return [...used, ...others.sort().map((project) => ({ project, requests: 0, bytesIn: 0, bytesOut: 0, openS: 0, cpuS: 0, memMb: null }))]
}

function OnTheDisk({ server, room }: { server: ServerNow; room: ServerRoom }) {
  const { t } = useTranslation()
  const projects = Object.values(room.projects)
  const known = [
    { label: t('metrics.diskVersions'), value: projects.reduce((a, p) => a + p.versions, 0) },
    { label: t('metrics.diskStatic'), value: room.shared },
    { label: t('metrics.diskProjects'), value: projects.reduce((a, p) => a + p.disk, 0) },
    { label: t('metrics.databases'), value: room.databases },
    { label: t('metrics.files'), value: room.files },
    { label: t('nav.logs'), value: room.logs },
  ]
  const rest = Math.max(0, server.diskUsed - known.reduce((a, k) => a + k.value, 0))
  const rows = [...known.filter((k) => k.value > 0), { label: t('metrics.diskSystem'), value: rest }].sort((a, b) => b.value - a.value)
  return (
    <Panel>
      <PanelHeader title={t('metrics.diskBreakdown')} description={t('metrics.diskBreakdownDesc', { used: bytes(server.diskUsed), total: bytes(server.diskTotal) })} />
      <ul className="grid gap-x-8 gap-y-4 px-5 pt-1 pb-6 sm:grid-cols-2">
        {rows.map((r) => (
          <li key={r.label}>
            <p className="flex items-baseline justify-between gap-3 text-sm">
              <span>{r.label}</span>
              <span className="tnum font-medium">{bytes(r.value)}</span>
            </p>
            <Meter value={r.value} max={server.diskTotal} tone="chart" className="mt-1.5" />
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function seconds(s: number, t: TFunction, language: string) {
  if (s < 1) return t('metrics.millisecondsValue', { amount: Math.round(s * 1000) })
  if (s < 60) return t('metrics.secondsValue', { amount: s.toFixed(1) })
  return metricDuration(Math.round(s), language)
}

const HEAD = 'px-3 py-2 text-right font-medium last:pr-5'
const CELL = 'tnum px-3 py-2.5 text-right last:pr-5'

function Projects({ rows, room }: { rows: ServerProjectUse[]; room: ServerRoom | undefined }) {
  const { t, i18n } = useTranslation()
  const all = rows.reduce((a, r) => a + r.cpuS, 0)
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-xl text-sm">
        <thead className="border-y text-xs text-muted-foreground">
          <tr>
            <th className={cn(HEAD, 'pl-5 text-left')}>{t('projects.project')}</th>
            <th className={HEAD}>{t('projects.requests')}</th>
            <th className={HEAD}>{t('usage.cpu')}</th>
            <th className={HEAD}>{t('metrics.running')}</th>
            <th className={HEAD}>{t('usage.memory')}</th>
            <th className={HEAD}>{t('usage.disk')}</th>
            <th className={HEAD}>{t('metrics.incoming')}</th>
            <th className={HEAD}>{t('metrics.outgoing')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.project} className="border-b last:border-0">
              <td className="py-2.5 pr-3 pl-5">
                <Name project={r.project} room={room} />
              </td>
              <td className={CELL}>{compact(r.requests)}</td>
              <td className={CELL}>
                {seconds(r.cpuS, t, i18n.language)}
                <Of part={r.cpuS} all={all} />
              </td>
              <td className={CELL}>{seconds(r.openS, t, i18n.language)}</td>
              <td className={CELL}>{r.memMb === null ? '–' : bytes(r.memMb * 1024 * 1024)}</td>
              <td className={CELL}>{of(room, r.project)}</td>
              <td className={CELL}>{bytes(r.bytesIn)}</td>
              <td className={CELL}>{bytes(r.bytesOut)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** One that's deleted has no page any more: whatever is still there keeps a version, so it takes room. */
function Name({ project, room }: { project: string; room: ServerRoom | undefined }) {
  const { t } = useTranslation()
  const row = 'flex min-w-0 items-center gap-2.5 font-medium'
  if (project === FILES) {
    return (
      <Link to="/storage" className={cn(row, 'hover:underline')}>
        <span className="flex size-6 items-center justify-center">
          <FolderOpen className="size-4 text-muted-foreground" />
        </span>
        {t('metrics.files')}
      </Link>
    )
  }
  if (room && !room.projects[project]) {
    return (
      <span className={row}>
        <ProjectLogo name={project} className="size-6 opacity-50" />
        {project} <span className="text-xs font-normal text-muted-foreground">{t('metrics.deleted')}</span>
      </span>
    )
  }
  return (
    <Link to="/projects/$project" params={{ project }} className={cn(row, 'hover:underline')}>
      <ProjectLogo name={project} className="size-6" />
      <ProjectName id={project} />
    </Link>
  )
}

/** What a project takes of the disk. */
function of(room: ServerRoom | undefined, project: string) {
  if (project === FILES) return room ? bytes(room.files) : '–'
  const p = room?.projects[project]
  return p ? bytes(p.versions + p.disk) : '–'
}

/** A project's share of what they all used. */
function Of({ part, all }: { part: number; all: number }): ReactNode {
  return all > 0 && <span className="ml-1.5 text-xs text-muted-foreground">{Math.round((part / all) * 100)}%</span>
}
