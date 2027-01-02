/*
 * A server of one's own, as the dashboard shows it: how busy its processor, memory and disk are, and
 * what each project used of it. The numbers are the log store's: the host's from the server
 * program (crates/server/src/metrics.rs), the projects' from the router's rows, asked for the way
 * `orbit usage` does (crates/cli/src/observe.rs). A server costs the same however much it's
 * used, so nothing here has a price.
 */

import type { CheckUp, ServerDisk, ServerNow, ServerProjectUse, ServerRoom, ServerUsage } from '../lib/data/types.ts'
import { FILES_USAGE_PROJECT } from '../lib/server-usage.ts'
import { need } from './auth.ts'
import { cached, cachedBy } from './aws.ts'
import { askServer } from './backups.ts'
import { query } from './clickhouse.ts'
import { capacitySeries, cpuSeries, hosts } from './infra.ts'

const DAY = 86_400_000

/** The server's last quarter of an hour, and its processor over the last hour. Null while nothing has been measured. */
export const serverNow = cached(10_000, async (): Promise<ServerNow | null> => {
  const [[h], series, capacity] = await Promise.all([hosts(), cpuSeries(), capacitySeries().catch(() => [])])
  // A single cumulative counter sample has no CPU delta yet. Wait for the next poll.
  if (!h || h.seconds <= 0) return null
  const disks: ServerDisk[] = [{ mountpoint: '/', role: 'system', used: h.disk_used, total: h.disk_total }]
  if (h.data_disk_total > 0) {
    disks.push({ mountpoint: h.data_disk_mount || '/data', role: 'data', used: h.data_disk_used, total: h.data_disk_total })
  }
  const primary = disks.find(disk => disk.role === 'data') ?? disks[0]
  return {
    cpuPct: h.cpu_busy * 100,
    memUsed: Math.max(0, h.mem_total - h.mem_available),
    memTotal: h.mem_total,
    diskUsed: primary.used,
    diskTotal: primary.total,
    disks,
    load: [h.load1, h.load5, h.load15],
    uptimeS: h.uptime,
    at: h.latest,
    capacity: capacity.filter(row => row.router === h.router).map(({ memory, systemDisk, dataDisk, hasData }) => ({
      memory,
      systemDisk,
      dataDisk,
      hasData,
    })),
    cpu: series.filter(row => row.router === h.router).map((s) => ({ t: s.t, cpu: s.cpu * 100 })),
  }
})

// Every Files store counts as `files:ID`; group them together in the resource view.
const USED_SQL = `
WITH
  req AS (SELECT if(startsWith(r.project, '${FILES_USAGE_PROJECT}'), '${FILES_USAGE_PROJECT}', r.project) AS k, sum(r.requests) AS requests, sum(r.bytes_out) AS bytes_out, sum(r.bytes_in) AS bytes_in
          FROM orbit.requests_1m AS r
          WHERE r.minute >= toStartOfMinute(fromUnixTimestamp64Milli({from:Int64}, 'UTC')) AND r.entry = 'https'
          GROUP BY k),
  used AS (SELECT u.project AS k, sumIf(u.quantity, u.meter = 'app_cpu_us') / 1000000 AS cpu_s, sumIf(u.quantity, u.meter = 'app_awake_ms') / 1000 AS open_s,
                  sumIf(u.quantity, u.meter = 'app_held_mb_ms') / 1000 AS held
           FROM orbit.usage_1h AS u
           WHERE u.hour >= toStartOfHour(fromUnixTimestamp64Milli({from:Int64}, 'UTC')) AND u.meter IN ('app_cpu_us', 'app_awake_ms', 'app_held_mb_ms')
           GROUP BY k)
SELECT if(req.k != '', req.k, used.k) AS project, req.requests AS requests, req.bytes_out AS bytesOut,
       req.bytes_in AS bytesIn, used.open_s AS openS, used.cpu_s AS cpuS, used.held AS held
FROM req FULL OUTER JOIN used ON req.k = used.k
WHERE project != ''
ORDER BY cpuS DESC, requests DESC`

/** What each project used in the last `days` days, the busiest first. */
export const serverUsage = cachedBy(30_000, async (days: string): Promise<ServerUsage> => {
  const from = Date.now() - Number(days) * DAY
  const rows = await query<Omit<ServerProjectUse, 'memMb'> & { held: number }>(USED_SQL, { from })
  return { from, projects: rows.map((r) => ({ project: r.project, requests: r.requests ?? 0, bytesIn: r.bytesIn ?? 0, bytesOut: r.bytesOut ?? 0, openS: r.openS ?? 0, cpuS: r.cpuS ?? 0, memMb: r.held > 0 && r.openS > 0 ? r.held / r.openS : null })) }
})

/** What takes the room on the server's disk. It walks folders the first time: once in five minutes is enough. */
export const serverRoom = cached(300_000, () => askServer<ServerRoom>({ op: 'room' }))

let looked: { at: number; found: Promise<CheckUp> } | undefined

/** How the server is, as `orbit server doctor` says: the last look, or a new one. An owner's, since it says what's weak. */
export async function checkUp(again: boolean): Promise<CheckUp> {
  await need('owner')
  if (again || !looked || Date.now() - looked.at > 600_000) {
    const found = askServer<CheckUp>({ op: 'doctor' })
    looked = { at: Date.now(), found }
    found.catch(() => (looked = undefined))
  }
  return looked.found
}
