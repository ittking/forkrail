/*
 * A server that has more visitors than it can take: what each project's app gets then
 * (crates/common/src/busy.rs in forkrail/forkrail), and how many builds run beside the apps
 * (crates/server/src/turns.rs there).
 */

export const PRIORITIES = ['high', 'normal', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]

export interface Busy {
  priority: Priority
  /** How long a request waits in line, in seconds. */
  waitS: number
  /** Another address where the app runs, which gets the visitors that it has no time for here. */
  overflow: string | null
}

/** The router's own (crates/common/src/busy.rs). */
export const WAIT_S = 10
export const MAX_WAIT_S = 60

/** A project's `busy` in the routing table, with the defaults where it says nothing. */
export function busyOf(own: { priority?: string; wait_s?: number; overflow?: string } | undefined): Busy {
  return {
    priority: PRIORITIES.find((p) => p === own?.priority) ?? 'normal',
    waitS: Math.min(own?.wait_s ?? WAIT_S, MAX_WAIT_S),
    overflow: own?.overflow ? siteOf(own.overflow) : null,
  }
}

/** The same as the control function and the CLI name them. */
export const busyAnswer = (b: Busy) => ({ priority: b.priority, wait_s: b.waitS, overflow: b.overflow })

/**
 * A site's address as the server keeps it, `https://shop.example.com`, or null when `text` isn't one:
 * it stands for the whole site, so it has no path. The server looks at it once more, and asks it.
 */
export function siteOf(text: string): string | null {
  const said = text.trim()
  if (!said || /\s/.test(said)) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(said) ? said : `https://${said}`)
    const whole = url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password
    return whole && /^https?:$/.test(url.protocol) && /[.:]/.test(url.hostname) ? url.origin : null
  } catch {
    return null
  }
}

/** Those settings as sent, each as it is or left out; throws what's wrong with one. */
export function checkBusy(d: unknown): Partial<Busy> | undefined {
  if (d === undefined || d === null || typeof d !== 'object') return undefined
  const o = d as Record<string, unknown>
  const out: Partial<Busy> = {}
  if (o.priority !== undefined) {
    const priority = PRIORITIES.find((p) => p === o.priority)
    if (!priority) throw new Error('Priority: high, normal or low')
    out.priority = priority
  }
  if (o.waitS !== undefined) {
    if (typeof o.waitS !== 'number' || !Number.isInteger(o.waitS) || o.waitS < 0 || o.waitS > MAX_WAIT_S) throw new Error(`Waiting: from 0 to ${MAX_WAIT_S} seconds`)
    out.waitS = o.waitS
  }
  if (o.overflow !== undefined) {
    const site = typeof o.overflow === 'string' ? siteOf(o.overflow) : null
    if (o.overflow !== null && !site) throw new Error('Another address: a site such as https://shop.example.com, without a path')
    out.overflow = site
  }
  return out
}

/** How many builds the server makes at once. */
export interface Builds {
  /** What an owner chose; null goes by the server's size. */
  atOnce: number | null
  /** What suits the server. */
  most: number
  processors: number
  memoryGb: number
  running: number
  waiting: number
}

/** As many boxes as a server has for builds (crates/common/src/boxes.rs `BUILD_SLOTS`). */
export const MAX_BUILDS = 32

/** As the server's own process says it (crates/server/src/builds.rs `say`). */
export interface BuildsAnswer {
  at_once: number | null
  most: number
  processors: number
  memory_gb: number
  running: unknown[]
  waiting: number
}

export const buildsOf = (a: BuildsAnswer): Builds => ({ atOnce: a.at_once, most: a.most, processors: a.processors, memoryGb: a.memory_gb, running: a.running.length, waiting: a.waiting })

/** The numbers to choose from: every one up to a few more than suit the server, and the one that's chosen. */
export function buildChoices(b: Pick<Builds, 'most' | 'atOnce'>): number[] {
  const upTo = Math.min(Math.max(4, b.most * 2), MAX_BUILDS)
  return [...new Set([...Array.from({ length: upTo }, (_, i) => i + 1), ...(b.atOnce ? [b.atOnce] : [])])].sort((x, y) => x - y)
}
