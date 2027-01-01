/*
 * This server's backups, which its own process makes (crates/server/src/backup in
 * ittking/orbit). It answers as `orbit-server`, to this dashboard's key and to root's.
 */

import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda'

import { type BackupPlace, type Backups, type DiskUse, diskUseOf } from '../lib/backups.ts'
import { audited } from './accounts.ts'
import { actor, need } from './auth.ts'
import { client } from './aws.ts'
import { write } from './web-table.ts'

type Answer = { backups: Backups; working?: boolean; recovery?: string }

async function ask(request: Record<string, unknown>): Promise<Answer> {
  await need('owner')
  return askServer<Answer>(request)
}

/** What the server's own process says; whoever asks may know it. It answers as Lambda would, so it has as long. */
export async function askServer<T>(request: Record<string, unknown>): Promise<T> {
  const out = await client(LambdaClient).send(new InvokeCommand({ FunctionName: 'orbit-server', Payload: new TextEncoder().encode(JSON.stringify(request)) }))
  const answer = JSON.parse(new TextDecoder().decode(out.Payload)) as T
  const { state, error, errorMessage } = (answer ?? {}) as { state?: unknown; error?: string; errorMessage?: string }
  const why = (typeof state === 'string' ? undefined : error) ?? errorMessage
  if (why) throw new Error(why.slice(0, 500))
  return answer
}

export const backups = () => ask({ op: 'backups' })

/** How full a project's disk is, and the one its previews share; null for one it hasn't. */
export async function diskUse(project: string): Promise<DiskUse> {
  await need('viewer')
  return diskUseOf(project, await askServer<Parameters<typeof diskUseOf>[1]>({ op: 'disks' }))
}

/** Where they go from now on, and the first one. The recovery key comes back this once. */
export async function backupsTo(place: BackupPlace): Promise<string> {
  const { recovery } = await ask({ op: 'backups_to', endpoint: place.endpoint, region: place.region, bucket: place.bucket, folder: place.folder, key_id: place.keyId, key: place.key })
  const { by } = await actor()
  await write(audited(by, 'backups_set', place.bucket, { endpoint: place.endpoint || undefined })).catch(() => false)
  await ask({ op: 'backup' })
  return recovery ?? ''
}

export async function backupNow(): Promise<void> {
  await ask({ op: 'backup' })
}

export async function backupsOff(): Promise<void> {
  await ask({ op: 'backups_off' })
  const { by } = await actor()
  await write(audited(by, 'backups_off', null)).catch(() => false)
}
