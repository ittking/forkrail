/*
 * A server's backups with FORKRAIL_DATA=sample: the same functions as `backups.ts`, kept in this
 * server's memory, so the page can be tried. Nothing is written anywhere.
 */

import type { BackupPlace, Backups, DiskUse } from '../lib/backups.ts'
import { need } from './auth.ts'

const DAY = 86_400
const nameAt = (at: number) => new Date(at * 1000).toISOString().replace(/\.\d+Z$/, 'Z').replaceAll(':', '-')

let state: Backups | null = null
let workingUntil = 0

function s(): Backups {
  if (state) return state
  const night = Math.floor(Date.now() / 1000 / DAY) * DAY + 9600 - (Date.now() / 1000 % DAY < 9600 ? DAY : 0)
  state = {
    place: { endpoint: 'https://3f1c9a7e.r2.cloudflarestorage.com', region: 'auto', bucket: 'acme-backups', folder: 'forkrail/web-1-5d0c41ae' },
    last: { name: nameAt(night), at: night, took_ms: 41_200, files: 1312, new_files: 24, disks: 2, bytes: 2_140_000_000, sent: 38_400_000 },
    failed: null,
    tested: { name: nameAt(night - 3 * DAY), at: night - 3 * DAY + 60, why: null },
    kept: [0, 1, 2, 3, 4, 5, 6, 7, 14, 21].map((d) => nameAt(night - d * DAY)),
  }
  return state
}

function make() {
  workingUntil = Date.now() + 4000
  setTimeout(() => {
    const now = Math.floor(Date.now() / 1000)
    const b = s()
    b.last = { name: nameAt(now), at: now, took_ms: 3900, files: 1312, new_files: 3, disks: 2, bytes: 2_140_000_000, sent: 5_100_000 }
    b.tested ??= { name: nameAt(now), at: now, why: null }
    b.kept = [nameAt(now), ...b.kept]
  }, 4000).unref()
}

export async function backups(): Promise<{ backups: Backups; working: boolean }> {
  await need('owner')
  return { backups: s(), working: Date.now() < workingUntil }
}

/** The sample projects' disks, in GB: one that fills up. Kept in this server's memory, so that it can be made larger. */
const disks = new Map([['reviews', 10]])
export const sampleDisk = (project: string): number | null => disks.get(project) ?? null
export function setSampleDisk(project: string, gb: number | null) {
  if (gb === null) disks.delete(project)
  else disks.set(project, gb)
}

export async function diskUse(project: string): Promise<DiskUse> {
  await need('viewer')
  const gb = sampleDisk(project)
  if (gb === null) return { production: null, previews: null, roomGb: 24 }
  const left = Math.max(0, gb * 1024 - 9_390)
  const fills = left * 10 < gb * 1024 ? 'nearly' : null
  return { production: { gb, usedMb: 9_390, leftMb: left, fills, larger: Math.min(gb * 2, gb + 24) }, previews: { gb: Math.min(gb, 2), usedMb: 41, leftMb: 1_960, fills: null, larger: null }, roomGb: 24 }
}

export async function backupsTo(place: BackupPlace): Promise<string> {
  await need('owner')
  state = { place: { endpoint: place.endpoint || null, region: place.region || (place.endpoint ? 'auto' : 'us-east-1'), bucket: place.bucket, folder: `${place.folder || 'forkrail'}/web-1-5d0c41ae` }, last: null, failed: null, tested: null, kept: [] }
  make()
  return 'SAMP-LEKE-YTHA-TOPE-NSNO-THIN-GATA-LL00'
}

export async function backupNow(): Promise<void> {
  await need('owner')
  make()
}

export async function backupsOff(): Promise<void> {
  await need('owner')
  state = { ...s(), place: null }
}
