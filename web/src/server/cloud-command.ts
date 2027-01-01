/*
 * What Forkrail Cloud itself asks of a server that's connected to it
 * (forkrail `crates/common/src/connected.rs`): a project of the server's team at
 * Cloud is put here, its settings, its versions. Cloud signs each request, for
 * this server alone and for a few minutes; its public keys came when the server
 * was connected, and go when it's disconnected. Nobody else's word counts, and
 * no key is kept that could make one.
 *
 * It's an owner's word, but for these few things alone (`cloudMayAsk`), and for the
 * projects that Cloud put here. What else runs on the server is none of Cloud's
 * business, with one exception: when an owner of the team at Cloud says so there,
 * a project of theirs takes the place of one of the same name that was made here,
 * and has its env vars, database and disk from then on. Cloud's key could say that
 * too, so it's worth as much as the apps on every connected server.
 */

import { createPublicKey, verify } from 'node:crypto'

/** How far ahead a signature may be made, and how far apart two clocks may be, in seconds. */
const AHEAD_S = 600
const CLOCK_S = 60
/** An Ed25519 public key as SPKI: this, and its 32 bytes. */
const SPKI = '302a300506032b6570032100'

export type Connected = { server: string; command_keys?: string[] }

/** What a word of Cloud's is for: anything it may ask (`cloudMayAsk`), or its projects' logs alone. */
export type Word = 'command' | 'logs'

/** Whether `text` (`<until>.<signature>`) is Cloud's word for this server at `now` (Unix seconds). */
export function isClouds(text: string, connected: Connected | undefined, now: number, what: Word = 'command'): boolean {
  const [, until, signature] = /^(\d{1,12})\.([0-9a-f]{128})$/.exec(text) ?? []
  if (!connected || !signature || Number(until) + CLOCK_S < now || Number(until) > now + AHEAD_S + CLOCK_S) return false
  const message = Buffer.from(`forkrail-cloud.${what}.${connected.server}.${until}`)
  return (connected.command_keys ?? []).some((key) => {
    if (!/^[0-9a-f]{64}$/.test(key)) return false
    return verify(null, message, createPublicKey({ key: Buffer.from(SPKI + key, 'hex'), format: 'der', type: 'spki' }), Buffer.from(signature, 'hex'))
  })
}

/**
 * Whether that's something Cloud asks for at all: `/api/v1/` and what it wants there.
 * `project`: only of one that Cloud put here. `schedules`: the project is in the
 * body, and it's one of those too; one of its schedules can be run (`cloudMayRun`).
 * Its `word` for the logs gets it those of one project, and the other gets it no logs.
 */
export function cloudMayAsk(method: string, path: string, word: Word = 'command'): { project?: string; schedules?: true } | null {
  const [what, name, set, ...more] = path.replace(/^\/api\/v1\//, '').split('/')
  if (more.length) return null
  if (word === 'logs' || set === 'logs') return word === 'logs' && method === 'POST' && what === 'projects' && name && set === 'logs' ? { project: name } : null
  if (name === undefined && method === 'POST' && what === 'schedules') return { schedules: true }
  if (name === undefined) return (method === 'GET' && what === 'whoami') || (method === 'POST' && what === 'uploads') ? {} : null
  if (method !== 'POST') return null
  if (what === 'cloud' && set === undefined) return {}
  return what === 'projects' && name && (set === 'redirects' || set === 'routes') ? { project: name } : null
}

/** Whether that's one of Cloud's projects' schedules to run, and nothing else about them. `clouds`: the projects that Cloud put here. */
export const cloudMayRun = (op: { op: string; project?: string }, clouds: Record<string, unknown>) => op.op === 'run' && !!op.project && Object.hasOwn(clouds, op.project)

/**
 * Why the server's own process refused a request, if it did. How one of Cloud's projects stands
 * (`state`: `failed`, or `taken` when the name is another project's here) has its reason in `error`
 * too, and that's an answer, for Cloud to get as it is.
 */
export function refusalIn(answer: unknown): string | undefined {
  const { state, error, errorMessage } = (answer ?? {}) as { state?: unknown; error?: string; errorMessage?: string }
  return (typeof state === 'string' ? undefined : error) ?? errorMessage
}
