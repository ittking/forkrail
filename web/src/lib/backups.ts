/*
 * A server's backups: what its own process says of them (crates/server/src/backup in
 * forkrail/forkrail), and what it's told. Times are in seconds, as it writes them.
 */

export interface Backups {
  /** Null while there are none. The bucket's key isn't in it, nor the recovery key. */
  place: { endpoint: string | null; region: string; bucket: string; folder: string } | null
  last: {
    name: string
    at: number
    took_ms: number
    files: number
    new_files: number
    /** Projects' disks in it, and those that aren't, with why: `my-app: …`. Missing from one made before there were disks. */
    disks?: number
    without?: string[]
    bytes: number
    sent: number
  } | null
  /** The last try that failed, if none has worked since. */
  failed: { at: number; why: string } | null
  /** The newest that was opened to see that it can be brought back, and why it couldn't be. */
  tested: { name: string; at: number; why: string | null } | null
  /** Every backup's name, the newest first. */
  kept: string[]
  /** The backup this server was brought back from, if it was: when that was made, and the folder it's in, if that's in the same bucket. */
  from?: { name: string; server: string; made: number; at: number; folder: string | null } | null
}

/** One of a project's disks on a server (crates/helper/src/disk.rs), of so many GB at most. */
export interface Disk {
  gb: number
  usedMb: number
  leftMb: number
  /** Less than a tenth is left, or next to nothing. */
  fills: 'nearly' | 'full' | null
  /** The next size worth having, in GB; null when the server has no room for one. */
  larger: number | null
}

export interface DiskUse {
  production: Disk | null
  previews: Disk | null
  /** How much larger they may be made, in GB; null from a server that doesn't say. */
  roomGb: number | null
}

/** What the server says of each disk (crates/server/src/functions.rs), as `project`'s. */
export function diskUseOf(project: string, said: { disks: { name: string; gb: number; used_mb: number; left_mb?: number; fills?: 'nearly' | 'full' | null; larger?: number | null }[]; room_gb?: number }): DiskUse {
  const one = (name: string): Disk | null => {
    const d = said.disks.find((x) => x.name === name)
    return d ? { gb: d.gb, usedMb: d.used_mb, leftMb: d.left_mb ?? Math.max(0, d.gb * 1024 - d.used_mb), fills: d.fills ?? null, larger: d.larger ?? null } : null
  }
  // Their names: crates/common/src/boxes.rs `disk_name`.
  return { production: one(project), previews: one(`${project}.previews`), roomGb: said.room_gb ?? null }
}

/** What's said of a disk that fills up; null while there's room. */
export function fillingUp(d: Disk | null | undefined): { full: boolean; title: string; body: string } | null {
  if (!d?.fills) return null
  const full = d.fills === 'full'
  const left = `${diskSize(d.leftMb)} of its ${d.gb} GB is left`
  return {
    full,
    title: full ? 'The disk is full' : 'The disk is nearly full',
    body: `${full ? `The app can’t save new files any more: ${left}.` : `${left}. Once it’s full, the app can’t save new files.`}${d.larger === null ? ' The server’s own disk has no room to make it larger: delete files the app no longer needs, keep fewer old versions, or give the server a larger disk.' : ''}`,
  }
}

export const diskSize = (mb: number) => (mb < 1024 ? `${mb} MB` : `${(mb / 1024).toFixed(1)} GB`)

export interface BackupPlace {
  /** The storage's address; empty for Amazon's own. */
  endpoint: string
  region: string
  bucket: string
  folder: string
  keyId: string
  key: string
}

/** What's wrong with a place someone typed, or null. */
export function placeProblem(p: BackupPlace): string | null {
  if (p.endpoint) {
    try {
      const url = new URL(p.endpoint)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'The address starts with https://'
      if (url.pathname !== '/' || url.search || url.username) return "The address is only the storage's: the bucket has a field of its own"
    } catch {
      return 'The storage’s address, such as https://ACCOUNT.r2.cloudflarestorage.com'
    }
  }
  if (!/^[a-zA-Z0-9._-]{1,255}$/.test(p.bucket)) return 'The bucket’s name'
  if (p.folder && !/^[a-zA-Z0-9._/-]{1,200}$/.test(p.folder)) return 'A folder has letters, digits, dots, dashes and slashes'
  if (p.region && !/^[a-z0-9-]{1,40}$/.test(p.region)) return 'The region, as the storage names it'
  if (!p.keyId) return 'The access key’s ID'
  if (!p.key) return 'The access key’s secret'
  return null
}

/** What someone typed, trimmed; throws what's wrong with it. */
export function checkPlace(d: unknown): BackupPlace {
  const given = (d ?? {}) as Record<string, unknown>
  const text = (name: keyof BackupPlace) => (typeof given[name] === 'string' ? (given[name] as string).trim().slice(0, 1000) : '')
  const endpoint = text('endpoint').replace(/\/+$/, '')
  const place = {
    endpoint: endpoint && !endpoint.includes('://') ? `https://${endpoint}` : endpoint,
    region: text('region'),
    bucket: text('bucket').replace(/^s3:\/\//, ''),
    folder: text('folder').replace(/^\/+|\/+$/g, ''),
    keyId: text('keyId'),
    key: text('key'),
  }
  const problem = placeProblem(place)
  if (problem) throw new Error(problem)
  return place
}

/** The time in a backup's name, `2026-12-27T02-40-00Z`. */
export function backupTime(name: string): number | null {
  const at = Date.parse(name.replace(/T(\d\d)-(\d\d)-(\d\d)Z$/, 'T$1:$2:$3Z'))
  return Number.isNaN(at) ? null : at
}
