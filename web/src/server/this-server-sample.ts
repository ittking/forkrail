import type { CheckUp, ServerNow, ServerRoom, ServerUsage } from '../lib/data/types.ts'

// Offline equivalents of the self-hosted usage queries. No cloud credentials or local daemon.
const GB = 1024 ** 3
const minute = 60_000

export function serverNow(now: number): ServerNow {
  const at = Math.floor(now / minute) * minute
  const cpu = Array.from({ length: 60 }, (_, i) => {
    const t = at - (59 - i) * minute
    return { t, cpu: Math.round(28 + 13 * Math.sin(t / minute / 4) + 7 * Math.cos(t / minute)) }
  })
  return {
    at, cpu, cpuPct: cpu[59].cpu, memUsed: 3 * GB, memTotal: 8 * GB,
    diskUsed: 24 * GB, diskTotal: 160 * GB,
    disks: [
      { mountpoint: '/', role: 'system', used: 16 * GB, total: 80 * GB },
      { mountpoint: '/data', role: 'data', used: 24 * GB, total: 160 * GB },
    ],
    capacity: Array.from({ length: 60 }, (_, i) => ({
      memory: 36 + Math.round(3 * Math.sin(i / 8)),
      systemDisk: 20,
      dataDisk: 15 + Math.round(Math.sin(i / 10)),
      hasData: true,
    })),
    load: [0.62, 0.7, 0.64], uptimeS: 829100,
  }
}

export function serverUsage(now: number, days: number): ServerUsage {
  return {
    from: now - days * 86_400_000,
    projects: ['pricing', 'listings', 'shipping'].map((project, i) => {
      const requests = (3 - i) * 3200 * days
      return { project, requests, bytesIn: requests * 512, bytesOut: requests * 10800, openS: requests * 5, cpuS: requests * 0.08, memMb: 128 * (i + 1) }
    }),
  }
}

export const room: ServerRoom = {
  projects: { pricing: { versions: GB, disk: 3 * GB }, listings: { versions: 2 * GB, disk: GB }, shipping: { versions: GB, disk: 0 } },
  files: 4 * GB, databases: GB, logs: 2 * GB, shared: GB,
}

export function checkUp(now: number): CheckUp {
  return {
    at: Math.floor(now / 1000), version: '0.2.0',
    found: ['Services', 'Processor', 'Memory', 'Disk', 'Network', 'Certificates', 'Backups'].map((name) => ({ name, level: 'ok', said: '' })),
  }
}
