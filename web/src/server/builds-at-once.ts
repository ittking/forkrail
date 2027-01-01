/*
 * How many builds this server makes at once: its own process decides, by the server's size or an
 * owner's number (crates/server/src/turns.rs in forkrail/forkrail).
 */

import { type Builds, type BuildsAnswer, buildsOf } from '../lib/busy.ts'
import { audited } from './accounts.ts'
import { actor, need } from './auth.ts'
import { askServer } from './backups.ts'
import { write } from './web-table.ts'

export async function builds(): Promise<Builds> {
  await need('viewer')
  return buildsOf(await askServer<BuildsAnswer>({ op: 'builds' }))
}

/** Null goes by the server's size again. */
export async function buildsAtOnce(atOnce: number | null): Promise<Builds> {
  await need('owner')
  const answer = await askServer<BuildsAnswer>({ op: 'builds_at_once', at_once: atOnce })
  const { by } = await actor()
  await write(audited(by, 'builds_at_once', atOnce === null ? 'auto' : String(atOnce))).catch(() => false)
  return buildsOf(answer)
}
