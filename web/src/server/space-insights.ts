import { windows } from '../lib/dashboard-buckets.ts'
import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { query } from './clickhouse.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { Cancelled, check, partition, transact } from './web-table.ts'

const HOUR = 3_600_000
const minute = 60_000
const readRoles: readonly SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
const projectId = /^prj-[a-f0-9]{32}$/
const projectName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'CONNECT', 'TRACE'])
const LOG_LIMIT = 100

type Project = { id: string; name: string }
type Traffic = { time: number; requests: number; errors: number; bytes: number; durationMs: number }
type Resource = { project: string; cpuMs: number | null; memoryMiB: number | null }
type RequestEvent = { kind: 'request'; project: string; time: number; method: string; status: number; durationMs: number }
type AppEvent = { kind: 'app'; project: string; time: number; stream: 'stdout' | 'stderr'; level: 'info' | 'warning' | 'error' }
type LogEvent = RequestEvent | AppEvent
type Window = { from: number; to: number; bucket: number; now: number; resourceFrom: number }

const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
const measured = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)

function sampleSeed(space: string, project: string) {
  let hash = 2166136261
  for (const char of space + '/' + project) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return hash >>> 0
}

function sampleOverview(space: string, projects: Project[], window: Window) {
  const traffic = new Map<number, Traffic>()
  const resources = projects.map(({ id }) => {
    const seed = sampleSeed(space, id)
    for (let t = window.from; t < window.to; t += window.bucket) {
      const step = Math.floor(t / window.bucket)
      const requests = 3 + (((seed % 197) + (step % 103) * ((seed % 11) + 1)) % 109)
      const errors = Math.min(requests, (seed + step * 3) % 6)
      const row = traffic.get(t) ?? { time: t, requests: 0, errors: 0, bytes: 0, durationMs: 0 }
      row.requests += requests
      row.errors += errors
      row.bytes += requests * (1024 + (seed % 8500))
      row.durationMs += requests * (15 + ((seed + step) % 97))
      traffic.set(t, row)
    }
    return { project: id, cpuMs: 4 + (seed % 30), memoryMiB: 28 + (seed % 131) }
  })
  return { traffic: [...traffic.values()], resources }
}

async function overview(ids: string[], w: Window): Promise<{ traffic: Traffic[]; resources: Resource[] }> {
  if (!ids.length) return { traffic: [], resources: [] }
  const [traffic, resources] = await Promise.all([
    query<Traffic>(
      `SELECT intDiv(toUInt64(toUnixTimestamp(r.minute)), {bucket:UInt32}) * {bucket:UInt32} * 1000 AS time,
              sum(r.requests) AS requests, sumIf(r.requests, r.status >= 500) AS errors,
              sum(r.bytes_out) AS bytes, sum(r.total_ms) AS durationMs
       FROM orbit.requests_1m AS r
       WHERE r.project IN {ids:Array(String)} AND r.entry = 'https'
         AND r.minute >= fromUnixTimestamp64Milli({from:Int64}, 'UTC')
         AND r.minute < fromUnixTimestamp64Milli({to:Int64}, 'UTC')
       GROUP BY time`,
      { ids, from: w.from, to: w.to, bucket: w.bucket / 1000 },
    ),
    query<Resource>(
      `SELECT r.project AS project, avgOrNull(r.cpu_us) / 1000 AS cpuMs, avgOrNull(r.rss_kb) / 1024 AS memoryMiB
       FROM orbit.requests AS r
       WHERE r.project IN {ids:Array(String)} AND r.entry = 'https'
         AND r.time >= fromUnixTimestamp64Milli({from:Int64}, 'UTC')
         AND r.time < fromUnixTimestamp64Milli({to:Int64}, 'UTC')
       GROUP BY r.project`,
      { ids, from: w.resourceFrom, to: w.now },
    ),
  ])
  return { traffic, resources }
}

function sampleLogs(space: string, projects: Project[], w: Window): LogEvent[] {
  const end = Math.floor(w.now / minute) * minute
  return projects.flatMap(({ id }): LogEvent[] => {
    const seed = sampleSeed(space, id)
    return Array.from({ length: 12 }, (_, index): LogEvent => {
      const time = end - ((seed % 25) + index * 120 + 1) * 1000
      return index % 3 === 0
        ? { kind: 'app', project: id, time, stream: index % 2 ? 'stderr' : 'stdout', level: index % 2 ? 'warning' : 'info' }
        : {
            kind: 'request',
            project: id,
            time,
            method: index % 2 ? 'GET' : 'POST',
            status: index % 5 ? 200 : 503,
            durationMs: 10 + ((seed + index * 17) % 350),
          }
    }).filter((event) => event.time >= w.from)
  })
}

/** Log metadata only. Paths, headers, query strings and stdout payloads may contain secrets. */
async function logs(ids: string[], w: Window): Promise<LogEvent[]> {
  if (!ids.length) return []
  const params = { ids, from: w.from, to: w.now, limit: LOG_LIMIT }
  const [requests, lines] = await Promise.all([
    query<Omit<RequestEvent, 'kind'>>(
      `SELECT q.project AS project, toUnixTimestamp64Milli(q.time) AS time,
              q.method AS method, q.status AS status, q.total_ms AS durationMs
       FROM orbit.requests AS q WHERE q.project IN {ids:Array(String)} AND q.entry = 'https'
         AND q.time >= fromUnixTimestamp64Milli({from:Int64}, 'UTC')
         AND q.time < fromUnixTimestamp64Milli({to:Int64}, 'UTC')
       ORDER BY q.time DESC LIMIT {limit:UInt32}`,
      params,
    ),
    query<Omit<AppEvent, 'kind'>>(
      `SELECT a.project AS project, toUnixTimestamp64Milli(a.time) AS time, a.stream AS stream, a.level AS level
       FROM orbit.app_logs AS a WHERE a.project IN {ids:Array(String)}
         AND a.time >= fromUnixTimestamp64Milli({from:Int64}, 'UTC')
         AND a.time < fromUnixTimestamp64Milli({to:Int64}, 'UTC')
       ORDER BY a.time DESC LIMIT {limit:UInt32}`,
      params,
    ),
  ])
  return [
    ...requests.map((r): RequestEvent => ({
      kind: 'request',
      project: r.project,
      time: number(r.time),
      method: methods.has(r.method) ? r.method : '—',
      status: Number.isInteger(r.status) && r.status >= 100 && r.status <= 599 ? r.status : 0,
      durationMs: number(r.durationMs),
    })),
    ...lines.map((r): AppEvent => ({
      kind: 'app',
      project: r.project,
      time: number(r.time),
      stream: r.stream === 'stderr' ? 'stderr' : 'stdout',
      level: r.level === 'error' || r.level === 'warning' ? r.level : 'info',
    })),
  ]
}

export async function handleInsights(view: SpaceView, data: Record<string, unknown>) {
  const space = view.current
  if (!space || !readRoles.includes(space.role) || (data.slug !== undefined && data.slug !== space.slug)) throw new Error('forbidden')
  const { op, id } = data
  const range = data.range ?? '24h'
  if (
    (op !== 'overview' && op !== 'logs') ||
    typeof range !== 'string' ||
    !Object.hasOwn(windows, range) ||
    (id !== undefined && (typeof id !== 'string' || id.length !== 36 || !projectId.test(id)))
  )
    throw new Error('invalid_request')

  const now = Date.now()
  const { duration, bucket } = windows[range as keyof typeof windows]
  const to = (Math.floor(now / bucket) + 1) * bucket
  const window: Window = { now, to, from: to - duration, bucket, resourceFrom: now - HOUR }
  const preview = process.env.ORBIT_DATA === 'sample'
  const pk = 'workspace-projects#' + space.id
  const spaceCheck = () => check({ pk: 'spaces-space#' + space.slug, sk: 'space' }, '#id = :id', { values: { ':id': space.id } })

  try {
    const membership = await spaceMembershipCheck(view.user.id, space.slug, readRoles)
    await transact([membership, spaceCheck()])
    const rows = await partition(pk, 'project#')
    const projects = rows.flatMap((row): Project[] =>
      typeof row.id === 'string' &&
      row.id.length === 36 &&
      projectId.test(row.id) &&
      typeof row.name === 'string' &&
      row.name.length <= 40 &&
      projectName.test(row.name) &&
      row.pk === pk &&
      row.sk === 'project#' + row.name &&
      (id === undefined || row.id === id)
        ? [{ id: row.id, name: row.name }]
        : [],
    )
    if (id !== undefined && projects.length === 0) throw new Error('not_found')
    const ids = [...new Set(projects.map((p) => p.id))]
    if (ids.length !== projects.length) throw new Error('conflict')
    const authorized = new Set(ids)
    const recheck = async () => {
      // Transaction limits allow 98 project checks alongside the membership and space checks.
      for (let offset = 0; offset < Math.max(1, projects.length); offset += 98) {
        await transact([
          membership,
          spaceCheck(),
          ...projects.slice(offset, offset + 98).map((p) => check({ pk, sk: 'project#' + p.name }, '#id = :id', { values: { ':id': p.id } })),
        ])
      }
    }

    await recheck()
    if (op === 'logs') {
      const events = preview ? sampleLogs(space.id, projects, window) : await logs(ids, window)
      await recheck()
      return {
        op: 'logs' as const,
        preview,
        projects,
        events: events
          .filter((event) => authorized.has(event.project) && event.time >= window.from && event.time < now)
          .sort((a, b) => b.time - a.time)
          .slice(0, LOG_LIMIT),
      }
    }
    const result = preview ? sampleOverview(space.id, projects, window) : await overview(ids, window)
    await recheck()

    const byTime = new Map(result.traffic.map((row) => [row.time, row]))
    const series = Array.from({ length: duration / bucket }, (_, index) => {
      const time = window.from + index * bucket
      const row = byTime.get(time)
      return { time, requests: number(row?.requests), errors: number(row?.errors), bytes: number(row?.bytes), durationMs: number(row?.durationMs) }
    })
    const totals = series.reduce(
      (sum, row) => ({
        requests: sum.requests + row.requests,
        errors: sum.errors + row.errors,
        bytes: sum.bytes + row.bytes,
        durationMs: sum.durationMs + row.durationMs,
      }),
      { requests: 0, errors: 0, bytes: 0, durationMs: 0 },
    )
    const resources = new Map(result.resources.filter((row) => authorized.has(row.project)).map((row) => [row.project, row]))
    return {
      op: 'overview' as const,
      preview,
      projects,
      series,
      totals: {
        requests: totals.requests,
        errors: totals.errors,
        bytes: totals.bytes,
        avgMs: totals.requests ? totals.durationMs / totals.requests : null,
      },
      resources: projects.map(({ id: project }) => ({
        project,
        cpuMs: measured(resources.get(project)?.cpuMs),
        memoryMiB: measured(resources.get(project)?.memoryMiB),
      })),
    }
  } catch (error) {
    if (error instanceof Cancelled) throw new Error(error.failed(0) || error.failed(1) ? 'forbidden' : 'conflict')
    if (error instanceof Error && ['forbidden', 'not_found', 'conflict'].includes(error.message)) throw new Error(error.message)
    throw new Error('unavailable')
  }
}
