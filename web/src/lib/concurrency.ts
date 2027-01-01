/**
 * Concurrent compute's cap on requests per instance: how many requests one
 * running function (a worker, crates/router/src/pool.rs) takes at once. The
 * range is control's (crates/cli/src/project.rs `MAX_INFLIGHT`): 1 is
 * concurrent compute off, its own setting. The default is the routers'
 * (`ORBIT_MAX_INFLIGHT`).
 */
export const MAX_INFLIGHT = { MIN: 2, MAX: 50, DEFAULT: 10 } as const

/** Memory per request the dashboard allows for: about one request per 50 MB (15 at 768 MB). */
const MB_PER_REQUEST = 50

/**
 * The most requests per instance offered for a function of `memoryMb`: about
 * one per 50 MB, never under the routers' default (which every function runs
 * now) nor over `MAX_INFLIGHT.MAX` (from 2,560 MB).
 */
export function inflightLimit(memoryMb: number): number {
  return Math.min(MAX_INFLIGHT.MAX, Math.max(MAX_INFLIGHT.DEFAULT, Math.floor(memoryMb / MB_PER_REQUEST)))
}

/** On a server, the largest disk a project can have, in GB, and what its previews share of one at most (crates/common/src/boxes.rs). */
export const MAX_DISK_GB = 4096
export const PREVIEWS_DISK_GB = 2

/** On a server of one's own, the most copies of an app that can be asked for (crates/cli/src/project.rs `COPIES`). */
export const MAX_COPIES = 64

/**
 * Maximum configurable request duration on a VPS, in seconds.
 * Older callers may still pass a deployment mode while they are migrated.
 */
export const maxDurationLimit = (_legacyPlace?: boolean) => 86_400
