import { createHash } from 'node:crypto'
import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { isWebEnv, isWebRange, WEB_RANGE_DEFAULT, webWindow, type WebEnv, type WebRange, type WebRow, type WebStats } from '../lib/web-analytics.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { Cancelled, check, get, partition, transact } from './web-table.ts'

const READERS: readonly SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
const DIMENSIONS = ['path', 'country', 'device', 'referrer'] as const
type Dimension = (typeof DIMENSIONS)[number]
type Stats = Pick<WebStats, 'recorded' | 'bucketMs' | 'totals' | 'series'> & { lists: Record<Dimension, WebRow[]> }
export type SpaceAnalyticsResult = { mode: 'preview' | 'live'; stats: Stats | null }
type Code = 'forbidden' | 'not_found' | 'invalid_request' | 'conflict' | 'unavailable'
class AnalyticsError extends Error {}
const fail = (code: Code): never => {
  throw new AnalyticsError(code)
}

function sample(space: string, project: string, range: WebRange, env: WebEnv, now: number): Stats {
  const seed = createHash('sha256')
    .update(space + ':' + project)
    .digest()
    .readUInt32BE(0)
  const { bucketMs, count, from } = webWindow(range, now)
  const day = 86_400_000
  const factor = env === 'all' ? 1 : env === 'production' ? 0.92 : 0.08
  const series = Array.from({ length: count }, (_, i) => {
    const t = from + i * bucketMs
    const wave = Math.sin(t / day + (seed % 173)) ** 2
    const visitors = Math.max(1, Math.round(((70 + (seed % 210)) * (0.55 + wave) * factor * bucketMs) / day))
    return { t, visitors, views: Math.round(visitors * (1.5 + wave)), bounce: 29 + Math.round(wave * 19) }
  })
  const visitors = series.reduce((sum, item) => sum + item.visitors, 0)
  const views = series.reduce((sum, item) => sum + item.views, 0)
  const bounce = series.reduce((sum, item) => sum + item.bounce * item.visitors, 0) / visitors
  const rank = (keys: string[]) =>
    keys
      .map((key, i) => {
        const share = Math.max(0.02, 0.48 - i * 0.12 + ((seed >>> (i * 5)) % 7) / 100)
        return { key, visitors: Math.round(visitors * share), views: Math.round(views * share) }
      })
      .sort((a, b) => b.visitors - a.visitors || b.views - a.views)
  return {
    recorded: true,
    bucketMs,
    totals: { visitors, views, bounce },
    series,
    lists: {
      path: rank(['/', '/docs', '/about', '/contact']),
      country: rank(['CN', 'US', 'DE', 'SG']),
      device: rank(['Desktop', 'Mobile', 'Tablet']),
      referrer: rank(['search.example.test', 'news.example.test', 'community.example.test']),
    },
  }
}

/** Return only the metrics and dimensions used by the workspace UI. */
function visible(stats: WebStats): Stats {
  return {
    recorded: stats.recorded,
    bucketMs: stats.bucketMs,
    totals: stats.totals,
    series: stats.series,
    lists: { path: stats.lists.path, country: stats.lists.country, device: stats.lists.device, referrer: stats.lists.referrer },
  }
}

export async function handleAnalytics(view: SpaceView, data: Record<string, unknown>): Promise<SpaceAnalyticsResult> {
  const space = view.current
  if (!space || !READERS.includes(space.role)) return fail('forbidden')
  const range = data.range === undefined ? WEB_RANGE_DEFAULT : data.range
  const env = data.env === undefined ? 'all' : data.env
  const id = data.id
  const all = data.op === 'workspace'
  if ((all ? id !== undefined : data.op !== 'read') || !isWebRange(range) || !isWebEnv(env) || (id !== undefined && (typeof id !== 'string' || !/^prj-[a-f0-9]{32}$/.test(id))))
    return fail('invalid_request')
  const preview = process.env.ORBIT_DATA === 'sample' && process.env.ORBIT_SPACES === '1'
  if (process.env.ORBIT_DATA === 'sample' && !preview) return fail('unavailable')
  const mode = preview ? 'preview' : 'live'
  try {
    const membership = await spaceMembershipCheck(view.user.id, space.slug, READERS)
    const spaceKey = { pk: 'spaces-space#' + space.slug, sk: 'space' }
    if ((await get(spaceKey))?.id !== space.id) return fail('forbidden')
    const guards = [membership, check(spaceKey, '#id = :id', { values: { ':id': space.id } })]
    if (!all && id === undefined) {
      await transact(guards)
      return { mode, stats: null }
    }
    const pk = 'workspace-projects#' + space.id
    const projects = (await partition(pk, 'project#')).filter(row => all || row.id === id)
    const ids = projects.map(row => {
      if (typeof row.id !== 'string' || !/^prj-[a-f0-9]{32}$/.test(row.id)) return fail('conflict')
      return row.id
    })
    if (!ids.length && !all) return fail('not_found')
    const verify = async () => {
      // Reserve two transaction slots for the membership and workspace checks.
      for (let i = 0; i < Math.max(ids.length, 1); i += 98) {
        await transact([...guards, ...projects.slice(i, i + 98).map(row =>
          check({ pk, sk: row.sk }, '#id = :id', { values: { ':id': row.id } }),
        )])
      }
    }
    await verify()
    if (!ids.length) return { mode, stats: null }
    const now = Date.now()
    if (preview) return { mode, stats: sample(space.id, ids.join(','), range, env, now) }
    const { webStats } = await import('./web-analytics.ts')
    const stats = visible(await webStats(all ? ids : ids[0], range, env, {}, now))
    await verify()
    return { mode, stats }
  } catch (error) {
    if (error instanceof AnalyticsError) throw error
    if (error instanceof Cancelled) {
      if (error.failed(0) || error.failed(1)) return fail('forbidden')
      if (error.failed(2)) return fail('not_found')
      return fail('conflict')
    }
    if (error instanceof Error && error.message === 'forbidden') return fail('forbidden')
    if (error instanceof Error && error.message === 'not_found') return fail('not_found')
    return fail('unavailable')
  }
}
