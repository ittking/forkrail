/*
 * What Forkrail Cloud's Logs show of a project that it put on this server: the
 * lines the app printed and the calls it made, asked for when somebody of the
 * project's team opens them there (`POST projects/<name>/logs`; who may ask, and
 * for which project, is cloud-command.ts's to say). They stay here: Cloud keeps
 * none of them. A request has the same id on both sides (forkrail
 * `connected::REQUEST`), so Cloud asks by the ids of the requests it shows.
 *
 * `want` says what for:
 *
 * - `updates`: of the requests in `known` (`{ id, started, lines, calls }`), the
 *   lines and calls of those that have more than the page has;
 * - `request`: all of one (`id`, `time`, `totalMs`);
 * - `lines`: the printed lines, the newest first, for its Runtime logs;
 * - `stats`: their chart and counts.
 *
 * Times are in milliseconds. The project is the address's, never the body's.
 */

import type { LineFilters, LogUpdate, RequestLog } from '../lib/data/types.ts'
import type { KnownRow } from './metrics.ts'

export class BadAsk extends Error {}

/** The most bytes of lines and calls in one answer; what's left out comes with the next one, or stays here. */
export const MOST = 3 * 1024 * 1024
/** Requests in one question, and lines in one answer. */
const MOST_KNOWN = 500
/** The chart's bars. */
const MOST_BUCKETS = 500
const LEVELS = ['info', 'warning', 'error']

type Said = Record<string, unknown>
export type Ask =
  | { want: 'updates'; known: KnownRow[] }
  | { want: 'request'; id: string; time: number; totalMs: number }
  | { want: 'lines'; from: number; to: number; limit: number; filters: LineFilters; beforeUs?: number }
  | { want: 'stats'; from: number; to: number; bucketMs: number; filters: LineFilters; sel?: { from: number; to: number } }

function whole(said: unknown, what: string, most = Number.MAX_SAFE_INTEGER): number {
  if (typeof said !== 'number' || !Number.isSafeInteger(said) || said < 0 || said > most) throw new BadAsk(`${what}: a whole number`)
  return said
}

function id(said: unknown): string {
  if (typeof said !== 'string' || !/^[\w-]{1,64}$/.test(said)) throw new BadAsk('id: a request’s')
  return said
}

function stretch(b: Said) {
  const from = whole(b.from, 'from')
  const to = whole(b.to, 'to')
  if (to < from) throw new BadAsk('to: after from')
  return { from, to }
}

function filters(said: unknown): LineFilters {
  const f = (said ?? {}) as Said
  const out: LineFilters = {}
  if (f.level !== undefined) {
    if (!Array.isArray(f.level) || !f.level.every((v) => LEVELS.includes(v))) throw new BadAsk(`level: of ${LEVELS.join(', ')}`)
    out.level = f.level
  }
  for (const [key, most] of [['q', 2_000], ['deployment', 64]] as const) {
    if (f[key] === undefined) continue
    if (typeof f[key] !== 'string' || f[key].length > most) throw new BadAsk(`${key}: text of at most ${most} characters`)
    out[key] = f[key]
  }
  return out
}

/** What a body asks for, each part checked. */
export function read(b: Said): Ask {
  switch (b.want) {
    case 'updates': {
      if (!Array.isArray(b.known) || b.known.length > MOST_KNOWN) throw new BadAsk(`known: at most ${MOST_KNOWN} requests`)
      return { want: 'updates', known: b.known.map((k: Said | null) => ({ id: id(k?.id), started: whole(k?.started, 'started'), lines: whole(k?.lines, 'lines'), calls: whole(k?.calls, 'calls') })) }
    }
    case 'request':
      return { want: 'request', id: id(b.id), time: whole(b.time, 'time'), totalMs: whole(b.totalMs, 'totalMs') }
    case 'lines':
      return { want: 'lines', ...stretch(b), limit: whole(b.limit, 'limit', 500), filters: filters(b.filters), ...(b.beforeUs === undefined ? {} : { beforeUs: whole(b.beforeUs, 'beforeUs') }) }
    case 'stats': {
      const at = stretch(b)
      const bucketMs = whole(b.bucketMs, 'bucketMs')
      if (bucketMs < 1_000 || (at.to - at.from) / bucketMs > MOST_BUCKETS) throw new BadAsk('bucketMs: too short')
      return { want: 'stats', ...at, bucketMs, filters: filters(b.filters), ...(b.sel ? { sel: stretch(b.sel as Said) } : {}) }
    }
    default:
      throw new BadAsk('want: updates, request, lines or stats')
  }
}

/** The first of `rows` that fit in `most` bytes. */
export function fitting<T>(rows: T[], most = MOST): T[] {
  let bytes = 0
  const end = rows.findIndex((row) => (bytes += Buffer.byteLength(JSON.stringify(row))) > most)
  return end < 0 ? rows : rows.slice(0, end)
}

/** One request's log, with as many of its lines as fit. */
export function fittingLog<T extends RequestLog | LogUpdate>(log: T, most = MOST): T {
  return { ...log, ...(log.appLines ? { appLines: fitting(log.appLines, most / 2) } : {}), ...(log.outgoing ? { outgoing: fitting(log.outgoing, most / 2) } : {}) }
}

export async function run(project: string, body: Said) {
  const ask = read(body)
  const m = await import('./metrics.ts')
  switch (ask.want) {
    case 'updates':
      return { updates: fitting((await m.logUpdates({ project, known: ask.known, now: Date.now() })).map((u) => fittingLog(u))) }
    case 'request':
      return { log: fittingLog(await m.requestLog({ project, id: ask.id, time: ask.time, totalMs: ask.totalMs })) }
    case 'lines':
      return { lines: fitting(await m.lineSearch({ project, ...ask })) }
    case 'stats':
      return { stats: await m.lineStats({ project, ...ask }) }
  }
}
