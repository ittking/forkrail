import { useTranslation } from 'react-i18next'
/*
 * On a server of one's own: how busy the server is, in the projects page's margin, and the Usage
 * page, which says whether all is well with it, and what each project uses of it instead of what
 * it cost.
 */

import { useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { keepPreviousData, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { CircleAlert, CircleCheck, CircleX, FolderOpen, Loader2 } from 'lucide-react'

import { Lines } from '#/components/charts'
import { Meter, Page, PageHeader, Panel, PanelHeader, SectionTitle, Segmented } from '#/components/common'
import { ProjectLogo } from '#/components/project-logo'
import { ProjectName } from '#/components/project-name'
import { Button } from '#/components/ui/button'
import { fetchCheckUp, q } from '#/lib/api'
import type { CheckUp, ServerNow, ServerProjectUse, ServerRoom } from '#/lib/data/types'
import { ago, bytes, compact, duration } from '#/lib/format'
import { FILES } from '#/lib/ledger'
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

function Shares({ s }: { s: ServerNow }) {
  const { t } = useTranslation()
  return (
    <>
      <Share label={t('usage.cpu')} used={s.cpuPct} of={100} note={t('usage.period')} warn={0.8} bad={0.95} />
      <Share label={t('usage.memory')} used={s.memUsed} of={s.memTotal} note={t('usage.used', { used: bytes(s.memUsed), total: bytes(s.memTotal) })} warn={0.85} bad={0.95} />
      <Share label={t('usage.disk')} used={s.diskUsed} of={s.diskTotal} note={t('usage.used', { used: bytes(s.diskUsed), total: bytes(s.diskTotal) })} warn={0.75} bad={0.9} />
    </>
  )
}

const NOTHING_YET = 'The first numbers come within a minute of the server starting.'

/** The projects page's margin. */
export function ServerBox({ className }: { className?: string }) {
  const { t } = useTranslation()
  const { server } = useSuspenseQuery(q.serverNow()).data
  return (
    <section aria-labelledby="server-title">
      <SectionTitle
        id="server-title"
        action={
          <Link to="/usage" className={className}>
            {t('common.details')}
          </Link>
        }
      >
        {t('usage.server')}
      </SectionTitle>
      <Link to="/usage" className="flex flex-col gap-4 rounded-2xl bg-card p-5 shadow-card outline-none transition-shadow hover:ring-1 hover:ring-foreground/20 focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {server ? <Shares s={server} /> : <p className="text-sm text-muted-foreground">{t('usage.empty')}</p>}
      </Link>
    </section>
  )
}

const WINDOWS = [
  { value: '1', label: '24 hours' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
] as const

export function ServerUsagePage() {
  const [days, setDays] = useState<(typeof WINDOWS)[number]['value']>('7')
  const { server } = useSuspenseQuery(q.serverNow()).data
  const used = useQuery({ ...q.serverUsage(Number(days)), placeholderData: keepPreviousData })
  const room = useQuery(q.serverRoom())
  const role = useRole()
  const projects = used.data && withRoom(used.data.usage.projects, room.data)
  return (
    <Page>
      <PageHeader title="Usage" description="How busy this server is, and what each project uses of it. It costs the same whatever they do." />
      <div className="flex flex-col gap-6">
        <Panel>
          <PanelHeader title="This server" description={server ? `Up ${duration(Math.round(server.uptimeS))}. Load ${server.load.map((l) => l.toFixed(2)).join(', ')}.` : NOTHING_YET} />
          {server && (
            <>
              <div className="grid gap-6 px-5 pt-4 pb-5 sm:grid-cols-3">
                <Shares s={server} />
              </div>
              <div className="border-t px-4 py-4">
                <p className="px-1 pb-1 text-xs text-muted-foreground">Processor, last hour</p>
                <Lines
                  points={server.cpu.map((p) => ({ t: p.t, values: [p.cpu] }))}
                  series={[{ key: 'cpu', label: 'Processor', color: 'var(--series)' }]}
                  bucketMs={60_000}
                  format={(v) => `${Math.round(v)}%`}
                  height={160}
                  label="The processor's use over the last hour"
                />
              </div>
            </>
          )}
        </Panel>
        {role === 'Owner' && <CheckUpPanel />}
        <Panel>
          <PanelHeader
            title="By project"
            description="Processor is all the time the app took of it, its starts too. Running is how long the app’s copies were awake, and Memory what one of them held meanwhile. Disk is the versions kept, and the project’s own disk."
            actions={<Segmented value={days} onChange={setDays} options={WINDOWS.map((w) => ({ ...w }))} label="Period" />}
          />
          {projects?.length ? (
            <Projects rows={projects} room={room.data} />
          ) : (
            <p className="px-5 pb-6 text-sm text-muted-foreground">{projects ? 'No requests in this period.' : used.error ? `The server’s logs didn’t answer: ${used.error.message}` : 'Adding it up…'}</p>
          )}
        </Panel>
        {server && room.data && <OnTheDisk server={server} room={room.data} />}
      </div>
    </Page>
  )
}

/* ── whether all is well ─────────────────────────────────────── */

const LEVEL = {
  fail: { icon: CircleX, tone: 'text-error', word: 'Wrong' },
  note: { icon: CircleAlert, tone: 'text-warning', word: 'Could be better' },
  ok: { icon: CircleCheck, tone: 'text-success', word: 'Fine' },
} as const

/** What `forkrail server doctor` finds: what's wrong first, and what's fine in one line. */
function CheckUpPanel() {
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
        title="Check-up"
        description={data ? `Looked ${ago(data.checkUp.at * 1000, data.now)}. The same as forkrail server doctor, on the server.` : 'Services, memory, disk, network, certificates, backups, and what keeps the server safe.'}
        actions={
          <Button size="sm" variant="outline" onClick={again} disabled={busy || (!data && !why)}>
            {busy && <Loader2 className="animate-spin" />}
            Look again
          </Button>
        }
      />
      {why ? <p className="px-5 pb-5 text-sm text-error">{why}</p> : data ? <Found of={data.checkUp} /> : <p className="px-5 pb-5 text-sm text-muted-foreground">Looking…</p>}
    </Panel>
  )
}

function Found({ of }: { of: CheckUp }) {
  const fine = of.found.filter((f) => f.level === 'ok')
  const rest = [...of.found.filter((f) => f.level === 'fail'), ...of.found.filter((f) => f.level === 'note')]
  return (
    <ul className="divide-y border-t text-sm">
      {rest.map((f, i) => (
        <Line key={i} level={f.level}>
          <p>
            <span className="font-medium">{f.name}:</span> {f.said}
          </p>
          {f.todo && <p className="mt-0.5 break-words text-muted-foreground">{f.todo}</p>}
        </Line>
      ))}
      {fine.length > 0 && (
        <Line level="ok">
          <p>
            <span className="font-medium">{rest.length ? 'The rest is fine' : 'All is well'}:</span> {[...new Set(fine.map((f) => f.name))].join(', ')}
          </p>
        </Line>
      )}
    </ul>
  )
}

function Line({ level, children }: { level: keyof typeof LEVEL; children: ReactNode }) {
  const { icon: Icon, tone, word } = LEVEL[level]
  return (
    <li className="flex gap-3 px-5 py-3">
      <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} aria-label={word} />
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
  const projects = Object.values(room.projects)
  const known = [
    { label: 'Versions of projects', value: projects.reduce((a, p) => a + p.versions, 0) },
    { label: 'Static files, shared by versions', value: room.shared },
    { label: 'Projects’ own disks', value: projects.reduce((a, p) => a + p.disk, 0) },
    { label: 'Databases', value: room.databases },
    { label: 'Files', value: room.files },
    { label: 'Logs', value: room.logs },
  ]
  const rest = Math.max(0, server.diskUsed - known.reduce((a, k) => a + k.value, 0))
  const rows = [...known.filter((k) => k.value > 0), { label: 'Forkrail, the system and the rest', value: rest }].sort((a, b) => b.value - a.value)
  return (
    <Panel>
      <PanelHeader title="On the disk" description={`${bytes(server.diskUsed)} of ${bytes(server.diskTotal)} is used. How long a project keeps its old versions is in its settings, under Deployments.`} />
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

const seconds = (s: number) => (s < 1 ? `${Math.round(s * 1000)} ms` : s < 60 ? `${s.toFixed(1)} s` : duration(Math.round(s)))

const HEAD = 'px-3 py-2 text-right font-medium last:pr-5'
const CELL = 'tnum px-3 py-2.5 text-right last:pr-5'

function Projects({ rows, room }: { rows: ServerProjectUse[]; room: ServerRoom | undefined }) {
  const all = rows.reduce((a, r) => a + r.cpuS, 0)
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-xl text-sm">
        <thead className="border-y text-xs text-muted-foreground">
          <tr>
            <th className={cn(HEAD, 'pl-5 text-left')}>Project</th>
            <th className={HEAD}>Requests</th>
            <th className={HEAD}>Processor</th>
            <th className={HEAD}>Running</th>
            <th className={HEAD}>Memory</th>
            <th className={HEAD}>Disk</th>
            <th className={HEAD}>In</th>
            <th className={HEAD}>Out</th>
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
                {seconds(r.cpuS)}
                <Of part={r.cpuS} all={all} />
              </td>
              <td className={CELL}>{seconds(r.openS)}</td>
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
  const row = 'flex min-w-0 items-center gap-2.5 font-medium'
  if (project === FILES) {
    return (
      <Link to="/storage" className={cn(row, 'hover:underline')}>
        <span className="flex size-6 items-center justify-center">
          <FolderOpen className="size-4 text-muted-foreground" />
        </span>
        Files
      </Link>
    )
  }
  if (room && !room.projects[project]) {
    return (
      <span className={row}>
        <ProjectLogo name={project} className="size-6 opacity-50" />
        {project} <span className="text-xs font-normal text-muted-foreground">deleted</span>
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
