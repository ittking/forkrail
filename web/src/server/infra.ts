/* VPS host and service metrics from the local log store, plus the server's certificates. */
import type { Infrastructure, Router } from '../lib/data/types.ts'
import { cached } from './aws.ts'
import { query } from './clickhouse.ts'
import { certificates } from './state.ts'

type Host = {
  router_region: string
  router: string
  seconds: number
  cpu_busy: number
  load1: number
  load5: number
  load15: number
  mem_total: number
  mem_available: number
  disk_used: number
  disk_total: number
  data_disk_used: number
  data_disk_total: number
  data_disk_mount: string
  rx: number
  tx: number
  tcp_established: number
  uptime: number
  latest: number
}

export async function hosts(): Promise<Host[]> {
  // Counters are cumulative: a window's use is its last sample less its first.
  return query<Host>(
    `SELECT c.router_region AS router_region, c.router AS router, max(c.seconds) AS seconds,
            1 - sumIf(c.used, c.name = 'cpu_seconds_total' AND c.mode IN ('idle', 'iowait'))
                / greatest(sumIf(c.used, c.name = 'cpu_seconds_total'), 1e-9) AS cpu_busy,
            maxIf(c.last, c.name = 'load1') AS load1, maxIf(c.last, c.name = 'load5') AS load5, maxIf(c.last, c.name = 'load15') AS load15,
            maxIf(c.last, c.name = 'memory_total_bytes') AS mem_total, maxIf(c.last, c.name = 'memory_available_bytes') AS mem_available,
            maxIf(c.last, c.name = 'filesystem_used_bytes' AND (c.role = 'system' OR (c.role = '' AND c.mountpoint = '/'))) AS disk_used,
            maxIf(c.last, c.name = 'filesystem_total_bytes' AND (c.role = 'system' OR (c.role = '' AND c.mountpoint = '/'))) AS disk_total,
            maxIf(c.last, c.name = 'filesystem_used_bytes' AND c.role = 'data') AS data_disk_used,
            maxIf(c.last, c.name = 'filesystem_total_bytes' AND c.role = 'data') AS data_disk_total,
            maxIf(c.mountpoint, c.name = 'filesystem_total_bytes' AND c.role = 'data') AS data_disk_mount,
            sumIf(c.used, c.name = 'network_receive_bytes_total') / greatest(max(c.seconds), 1) AS rx,
            sumIf(c.used, c.name = 'network_transmit_bytes_total') / greatest(max(c.seconds), 1) AS tx,
            maxIf(c.last, c.name = 'tcp_connections_total' AND c.state = 'established') AS tcp_established,
            maxIf(c.last, c.name = 'uptime') AS uptime,
            max(c.latest) AS latest
     FROM (
       SELECT h.router_region AS router_region, h.router AS router, h.name AS name,
              h.tags['cpu'] AS core, h.tags['mode'] AS mode, h.tags['state'] AS state, h.tags['device'] AS device,
              h.tags['role'] AS role, h.tags['mountpoint'] AS mountpoint,
              greatest(argMax(h.value, h.time) - argMin(h.value, h.time), 0) AS used,
              argMax(h.value, h.time) AS last,
              dateDiff('millisecond', min(h.time), max(h.time)) / 1000 AS seconds,
              toUnixTimestamp64Milli(max(h.time)) AS latest
       FROM orbit.host_metrics AS h
       WHERE h.time >= now() - INTERVAL 15 MINUTE
         AND (h.name NOT LIKE 'filesystem%' OR h.tags['role'] IN ('system', 'data') OR h.tags['mountpoint'] = '/')
         AND h.name NOT LIKE 'cgroup%'
       GROUP BY router_region, router, name, core, mode, state, device, role, mountpoint
     ) AS c
     GROUP BY router_region, router ORDER BY router_region`,
  )
}

export async function capacitySeries() {
  return query<{ router: string; memory: number; systemDisk: number; dataDisk: number; hasData: boolean }>(
    `SELECT router, minute, memory, system_disk AS systemDisk,
            if(data_total > 0, data_disk, 0) AS dataDisk, data_total > 0 AS hasData
     FROM (
       SELECT router, minute,
              100 * (1 - maxIf(value, name = 'memory_available_bytes')
                / greatest(maxIf(value, name = 'memory_total_bytes'), 1)) AS memory,
              100 * maxIf(value, name = 'filesystem_used_bytes'
                AND (role = 'system' OR (role = '' AND mountpoint = '/')))
                / greatest(maxIf(value, name = 'filesystem_total_bytes'
                  AND (role = 'system' OR (role = '' AND mountpoint = '/'))), 1) AS system_disk,
              100 * maxIf(value, name = 'filesystem_used_bytes' AND role = 'data')
                / greatest(maxIf(value, name = 'filesystem_total_bytes' AND role = 'data'), 1) AS data_disk,
              maxIf(value, name = 'filesystem_total_bytes' AND role = 'data') AS data_total
       FROM (
         SELECT h.router AS router, toUnixTimestamp(toStartOfMinute(h.time)) AS minute,
                h.name AS name, h.tags['role'] AS role, h.tags['mountpoint'] AS mountpoint,
                argMax(h.value, h.time) AS value
         FROM orbit.host_metrics AS h
         WHERE h.time >= now() - INTERVAL 15 MINUTE
           AND (h.name IN ('memory_available_bytes', 'memory_total_bytes')
             OR (h.name IN ('filesystem_used_bytes', 'filesystem_total_bytes')
               AND (h.tags['role'] IN ('system', 'data') OR h.tags['mountpoint'] = '/')))
         GROUP BY router, minute, name, role, mountpoint
       )
       GROUP BY router, minute
       HAVING maxIf(value, name = 'memory_total_bytes') > 0
         AND maxIf(value, name = 'filesystem_total_bytes' AND (role = 'system' OR (role = '' AND mountpoint = '/'))) > 0
     )
     ORDER BY minute`,
  )
}

export async function cpuSeries(): Promise<{ router: string; t: number; cpu: number }[]> {
  return query(
    `SELECT m.router AS router, m.t AS t, 1 - sumIf(m.used, m.mode IN ('idle', 'iowait')) / greatest(sum(m.used), 1e-9) AS cpu
     FROM (
       SELECT h.router AS router, toUnixTimestamp(toStartOfMinute(h.time)) * 1000 AS t, h.tags['cpu'] AS core, h.tags['mode'] AS mode,
              greatest(argMax(h.value, h.time) - argMin(h.value, h.time), 0) AS used
       FROM orbit.host_metrics AS h
       WHERE h.name = 'cpu_seconds_total' AND h.time >= now() - INTERVAL 61 MINUTE
       GROUP BY router, t, core, mode
     ) AS m
     GROUP BY router, t HAVING sum(m.used) > 0 ORDER BY t`,
  )
}

/**
 * CPU and memory of each orbit service by cgroup, and which router colour is
 * live. `samples` is how many readings the window has of it: a job a timer
 * starts for a few seconds (the log export) exists only while it runs, so it
 * turns up in a reading or two on one router and none on another.
 */
async function services(): Promise<{ router: string; cgroup: string; cpu: number; mem: number; samples: number }[]> {
  return query(
    `SELECT s.router AS router, s.cgroup AS cgroup,
            sumIf(s.used, s.name = 'cgroup_cpu_usage_seconds_total') / greatest(max(s.seconds), 1) AS cpu,
            sumIf(s.last, s.name = 'cgroup_memory_current_bytes') AS mem,
            max(s.n) AS samples
     FROM (
       SELECT h.router AS router, h.tags['cgroup'] AS cgroup, h.name AS name,
              greatest(argMax(h.value, h.time) - argMin(h.value, h.time), 0) AS used, argMax(h.value, h.time) AS last,
              dateDiff('millisecond', min(h.time), max(h.time)) / 1000 AS seconds, count() AS n
       FROM orbit.host_metrics AS h
       WHERE h.time >= now() - INTERVAL 15 MINUTE AND h.name LIKE 'cgroup%'
         AND h.tags['cgroup'] LIKE '%.service'
         AND (h.tags['cgroup'] LIKE '%orbit%' OR h.tags['cgroup'] LIKE '%systemd-journald%')
       GROUP BY router, cgroup, name
     ) AS s
     GROUP BY router, cgroup HAVING cpu > 0 OR mem > 0`,
  )
}

async function traffic(): Promise<{ router_region: string; rps: number }[]> {
  return query(
    `SELECT r.router_region AS router_region, sum(r.requests) / 900 AS rps
     FROM orbit.requests_1m AS r WHERE r.minute >= now() - INTERVAL 15 MINUTE GROUP BY router_region`,
  )
}

/**
 * The store's own state. `reader` may read orbit's tables and little of
 * `system` (not `disks` or `parts`), so the disk comes from the functions that
 * report on the data path and the stored size and rows from `system.tables`.
 */
const analytics = cached(60_000, async () => {
  const [info] = await query<{ version: string; disk_free: number; disk_total: number; stored: number; total_rows: number; lag_s: number | null }>(
    `SELECT version() AS version,
            filesystemAvailable() AS disk_free,
            filesystemCapacity() AS disk_total,
            (SELECT sum(t.total_bytes) FROM system.tables AS t WHERE t.database = currentDatabase()) AS stored,
            (SELECT sum(t.total_rows) FROM system.tables AS t WHERE t.database = currentDatabase()) AS total_rows,
            (SELECT if(count() = 0, NULL, dateDiff('millisecond', max(q.time), now64(6)) / 1000) FROM orbit.requests AS q WHERE q.time >= now() - INTERVAL 1 HOUR) AS lag_s`,
  )
  return info
})

export async function infrastructure(): Promise<Infrastructure> {
  const [hs, series, svc, tr, an, certs] = await Promise.all([
    hosts(),
    cpuSeries(),
    services(),
    traffic(),
    analytics().catch(() => null),
    certificates().catch(() => []),
  ])
  const routers = hs.map((h): Router => {
    const all = svc.filter((s) => s.router === h.router)
    // Only what runs all the time: a service is in every reading, a timer's job in one or two.
    const most = Math.max(0, ...all.map((s) => s.samples))
    const mine = all.filter((s) => s.samples >= most / 2)
    const blue = mine.filter((s) => s.cgroup.includes('orbit-router@blue')).reduce((a, s) => a + s.cpu, 0)
    const green = mine.filter((s) => s.cgroup.includes('orbit-router@green')).reduce((a, s) => a + s.cpu, 0)
    const pts = series.filter((s) => s.router === h.router).map((s) => ({ t: s.t, cpu: s.cpu * 100 }))
    const name = (c: string) => c.replace(/^.*\//, '').replace(/\.service$/, '').replace(/\\x40/g, '@')
    return {
      region: h.router_region,
      instance: h.router,
      color: green > blue ? 'green' : 'blue',
      uptimeS: h.uptime,
      cpuPct: h.cpu_busy * 100,
      memPct: (1 - h.mem_available / Math.max(1, h.mem_total)) * 100,
      load: [h.load1, h.load5, h.load15],
      rps: tr.find((t) => t.router_region === h.router_region)?.rps ?? 0,
      tcpConnections: h.tcp_established,
      healthy: Date.now() - h.latest < 2 * 60_000,
      series: pts,
      services: mine
        .map((s) => ({ name: name(s.cgroup), cpuPct: s.cpu * 100, memMb: s.mem / 1048576 }))
        .sort((a, b) => b.memMb - a.memMb),
      diskPct: (h.disk_used / Math.max(1, h.disk_total)) * 100,
      netInMbps: (h.rx * 8) / 1e6,
      netOutMbps: (h.tx * 8) / 1e6,
    }
  })
  return {
    routers,
    analytics: {
      ok: !!an,
      version: an ? `ClickHouse ${an.version}` : 'ClickHouse',
      diskUsedGb: an ? (an.disk_total - an.disk_free) / 1073741824 : 0,
      diskGb: an ? an.disk_total / 1073741824 : 0,
      storedGb: an ? (an.stored ?? 0) / 1073741824 : 0,
      totalRows: an?.total_rows ?? 0,
      lagS: an?.lag_s ?? null,
    },
    certificates: certs,
  }
}
