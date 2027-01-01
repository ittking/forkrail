import { randomUUID } from 'node:crypto'
import { PATH_TAG, pathProblem, pathTag, type CachePurge } from '../lib/next.ts'
import type { FwView } from '../lib/firewall.ts'
import type { RedirectsPage, RulesList } from '../lib/routing.ts'
import type { ControlRequest } from './control.ts'
import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { Cancelled, check, get, partition, put, transact } from './web-table.ts'

type RuleKind = 'firewall' | 'redirects' | 'routing'
export type NetworkRule = { id: string; path: string; value: string; status?: number }
export type NetworkSettings = {
  version: number | null
  cdn: boolean | null
  cache: boolean | null
  purged: { path: string; at: number; all?: boolean } | null
  firewall: NetworkRule[]
  redirects: NetworkRule[]
  routing: NetworkRule[]
}
export type NetworkView = {
  mode: 'preview' | 'live'
  access: { firewall: boolean; cdn: boolean; content: boolean }
  settings: NetworkSettings | null
  sections?: Record<RuleKind, { version: string | null; staging: string | null; omitted: number }>
  firewallEnabled?: boolean
}

const ADMINS: readonly SpaceRole[] = ['owner', 'admin']
const EDITORS: readonly SpaceRole[] = ['owner', 'admin', 'developer']
const READERS: readonly SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
const OPS = ['read', 'cdn', 'cache', 'purge', 'add', 'remove', 'publish', 'cdn_purge', 'firewall_enabled'] as const
type Operation = (typeof OPS)[number]
type Code = 'forbidden' | 'not_found' | 'invalid_request' | 'conflict' | 'unavailable'
class NetworkError extends Error {}
const fail = (code: Code): never => {
  throw new NetworkError(code)
}

function ruleKind(value: unknown): RuleKind {
  return value === 'firewall' || value === 'redirects' || value === 'routing' ? value : fail('invalid_request')
}

function pathOf(value: unknown): string {
  if (typeof value !== 'string' || value.length > 256 || !/^\/(?!\/)/.test(value) || /[\\\s?#\u0000-\u001f\u007f]|%(?:2f|5c|0d|0a)/i.test(value))
    return fail('invalid_request')
  return value
}

function destinationOf(value: unknown): string {
  if (typeof value !== 'string' || value.length > 256) return fail('invalid_request')
  if (value.startsWith('/')) return pathOf(value)
  if (!value.startsWith('https://') || /[\\\s\u0000-\u001f\u007f]/.test(value)) return fail('invalid_request')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return fail('invalid_request')
  }
  if (url.username || url.password || !url.hostname) return fail('invalid_request')
  if (url.href.length > 256) return fail('invalid_request')
  return url.href
}

function fresh(): NetworkSettings {
  return { version: 0, cdn: false, cache: false, purged: null, firewall: [], redirects: [], routing: [] }
}

const nativeVersion = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value)

function redirectKey(path: string): string {
  // Native redirects use percent-decoded, case-folded paths for removal.
  try {
    return decodeURIComponent(path.split(/[?#]/, 1)[0]).toLowerCase()
  } catch {
    return path.toLowerCase()
  }
}

function projected(checkValue: (value: unknown) => string, value: unknown): string | null {
  try {
    return checkValue(value)
  } catch {
    return null
  }
}

async function liveNetwork(
  uid: string,
  project: string,
  op: Operation,
  kind: RuleKind | null,
  data: Record<string, unknown>,
  access: NetworkView['access'],
  authorize: () => Promise<void>,
): Promise<NetworkView> {
  const { control } = await import('./control.ts')
  const call = async <T>(request: ControlRequest, write = false): Promise<T> => {
    await authorize()
    const result = await control<T>(request, 'workspace:' + uid, 'dashboard', write ? 'member' : 'viewer')
    if (!result.ok) {
      if (result.code === 'conflict' || result.code === 'not_found' || result.code === 'forbidden' || result.code === 'invalid_request')
        return fail(result.code)
      return fail('unavailable')
    }
    return result.result
  }
  const firewall = () => call<FwView>({ action: 'firewall', project, op: 'get' })
  const routing = () => call<RulesList>({ action: 'routes', project, op: 'list' })
  const redirects = () => call<RedirectsPage>({ action: 'redirects', project, op: 'list', limit: 1000 })
  const cache = () => call<{ project: string; purges: CachePurge[] }>({ action: 'cache', project, op: 'list' })
  const section = (current: { version?: string | null; staging: string | null }, omitted = 0) => ({
    version: nativeVersion(current.version) ? current.version : null,
    staging: nativeVersion(current.staging) ? current.staging : null,
    omitted,
  })
  function firewallRules(config: FwView['config']): NetworkRule[] {
    return config.rules.flatMap((rule) => {
      const c = rule.conditionGroup[0]?.conditions[0]
      const action = rule.action.mitigate.action
      const path = projected(pathOf, c?.value)
      return rule.active &&
        !rule.group &&
        rule.conditionGroup.length === 1 &&
        rule.conditionGroup[0].conditions.length === 1 &&
        c?.type === 'path' &&
        c.op === 'eq' &&
        !c.neg &&
        path &&
        (action === 'deny' || action === 'bypass') &&
        !rule.action.mitigate.bypassSystem
        ? [{ id: rule.id, path, value: action === 'deny' ? 'block' : 'allow' }]
        : []
    })
  }
  function redirectRules(page: RedirectsPage): NetworkRule[] {
    return page.redirects.flatMap((rule) => {
      const path = projected(pathOf, rule.source)
      const destination = projected(destinationOf, rule.destination)
      // Keep query values and fragments out of the workspace listing.
      const value = destination?.replace(/[?#].*$/, '')
      return path && value ? [{ id: path, path, value, status: rule.statusCode }] : []
    })
  }
  function routingRules(list: RulesList): NetworkRule[] {
    return list.rules.flatMap((rule) => {
      const path = projected(pathOf, rule.route.src)
      const value = projected(pathOf, rule.route.dest)
      return rule.enabled &&
        rule.type === 'rewrite' &&
        rule.srcSyntax === 'equals' &&
        !rule.route.has?.length &&
        !rule.route.missing?.length &&
        !rule.route.transforms?.length &&
        !Object.keys(rule.route.headers ?? {}).length &&
        rule.route.status == null &&
        path &&
        value
        ? [{ id: rule.id, path, value }]
        : []
    })
  }
  const verifyVersion = (current: { version?: string | null }) => {
    if (data.version !== (nativeVersion(current.version) ? current.version : null)) fail('conflict')
  }

  if (op === 'cdn' || op === 'cache') {
    await authorize()
    return fail('unavailable')
  }
  if (op === 'purge') {
    const path = pathOf(data.path)
    if (pathProblem(path)) return fail('invalid_request')
    await call({ action: 'cache', project, op: 'invalidate', tags: [pathTag(path)] }, true)
  } else if (op === 'cdn_purge') {
    if (data.confirm !== true) return fail('invalid_request')
    await call({ action: 'cache', project, op: 'purge' }, true)
  } else if (kind) {
    const path = op === 'add' ? pathOf(data.path) : null
    const value =
      op === 'add'
        ? kind === 'redirects'
          ? destinationOf(data.value)
          : kind === 'routing'
            ? pathOf(data.value)
            : data.value === 'allow' || data.value === 'block'
              ? data.value
              : fail('invalid_request')
        : null
    const id = data.rule
    if (op === 'remove' && (typeof id !== 'string' || !id.length || id.length > 256)) return fail('invalid_request')
    const action = kind === 'routing' ? 'routes' : kind
    if (op === 'publish') {
      const current = await (kind === 'firewall' ? firewall() : kind === 'routing' ? routing() : redirects())
      if ('project' in current && current.project !== project) return fail('unavailable')
      if (!nativeVersion(data.version)) return fail('invalid_request')
      if (current.staging !== data.version) return fail('conflict')
      await call({ action, project, op: 'publish', version: data.version }, true)
    } else if (kind === 'firewall') {
      const current = await firewall()
      if (current.project !== project) return fail('unavailable')
      verifyVersion(current)
      const rules = firewallRules(current.config)
      if (path && value) {
        if (rules.some((rule) => rule.path === path)) return fail('conflict')
        await call(
          {
            action: 'firewall',
            project,
            op: 'change',
            changes: [
              {
                action: 'rules.insert',
                value: {
                  name: path,
                  active: true,
                  conditionGroup: [{ conditions: [{ type: 'path', op: 'eq', value: path }] }],
                  action: { mitigate: { action: value === 'block' ? 'deny' : 'bypass' } },
                },
              },
            ],
          },
          true,
        )
      } else if (op === 'firewall_enabled') {
        if (typeof data.enabled !== 'boolean') return fail('invalid_request')
        await call({ action: 'firewall', project, op: 'change', changes: [{ action: 'firewallEnabled', value: data.enabled }] }, true)
      } else {
        const rule = rules.find((r) => r.id === id) ?? fail('not_found')
        await call({ action: 'firewall', project, op: 'change', changes: [{ action: 'rules.remove', id: rule.id }] }, true)
      }
    } else if (kind === 'routing') {
      const current = await routing()
      verifyVersion(current)
      const rules = routingRules(current)
      if (path && value) {
        if (path === value || current.rules.some((rule) => rule.srcSyntax === 'equals' && rule.route.src === path)) return fail('conflict')
        await call(
          {
            action: 'routes',
            project,
            op: 'add',
            rule: { name: path, enabled: true, srcSyntax: 'equals', route: { src: path, dest: value, caseSensitive: true } },
          },
          true,
        )
      } else {
        const rule = rules.find((r) => r.id === id) ?? fail('not_found')
        await call({ action: 'routes', project, op: 'remove', ids: [rule.id] }, true)
      }
    } else {
      const current = await redirects()
      verifyVersion(current)
      // Native removal can delete every case variant of a source. Refuse ambiguous edits.
      if (current.total > current.redirects.length) return fail('unavailable')
      const rules = redirectRules(current)
      if (path && value) {
        if (path === value || current.redirects.some((rule) => redirectKey(rule.source) === redirectKey(path))) return fail('conflict')
        await call(
          { action: 'redirects', project, op: 'add', redirects: [{ source: path, destination: value, statusCode: 307, caseSensitive: true }] },
          true,
        )
      } else {
        const rule = rules.find((r) => r.id === id) ?? fail('not_found')
        if (current.redirects.filter((r) => redirectKey(r.source) === redirectKey(rule.path)).length !== 1) return fail('conflict')
        await call({ action: 'redirects', project, op: 'remove', sources: [rule.path] }, true)
      }
    }
  }

  const [fw, redirectsPage, routes, cacheView] = await Promise.all([firewall(), redirects(), routing(), cache()])
  await authorize()
  if (fw.project !== project || cacheView.project !== project) return fail('unavailable')
  const settings = { ...fresh(), version: null, cdn: null, cache: null }
  settings.firewall = firewallRules(fw.config)
  settings.redirects = redirectRules(redirectsPage)
  settings.routing = routingRules(routes)
  for (const purge of cacheView.purges) {
    if (purge.src_images || purge.tags.length !== 1 || !Number.isSafeInteger(purge.at_ms)) continue
    const tag = purge.tags[0]
    const path = tag === '*' ? '' : tag.startsWith(PATH_TAG) ? projected(pathOf, tag.slice(PATH_TAG.length)) : null
    if (path !== null && (!settings.purged || purge.at_ms > settings.purged.at)) settings.purged = { path, at: purge.at_ms, all: tag === '*' }
  }
  return {
    mode: 'live',
    access,
    settings,
    firewallEnabled: fw.config.firewallEnabled,
    sections: {
      firewall: section(fw, fw.config.rules.length - settings.firewall.length),
      redirects: section(redirectsPage, redirectsPage.total - settings.redirects.length),
      routing: section(routes, routes.rules.length - settings.routing.length),
    },
  }
}

export async function handleNetwork(view: SpaceView, data: Record<string, unknown>): Promise<NetworkView> {
  const space = view.current
  if (!space) return fail('forbidden')
  const op = OPS.find((item) => data.op === item)
  if (!op || (data.id !== undefined && (typeof data.id !== 'string' || !/^prj-[a-f0-9]{32}$/.test(data.id)))) return fail('invalid_request')
  const kind = op === 'firewall_enabled' ? 'firewall' : op === 'add' || op === 'remove' || op === 'publish' ? ruleKind(data.kind) : null
  const preview = process.env.ORBIT_DATA === 'sample' && process.env.ORBIT_SPACES === '1'
  const roles = op === 'read' ? READERS : !preview || op === 'cdn' || kind === 'firewall' ? ADMINS : EDITORS
  if (!roles.includes(space.role)) return fail('forbidden')
  if (op !== 'read' && data.id === undefined) return fail('invalid_request')
  if (preview && op !== 'read' && (!Number.isSafeInteger(data.version) || (data.version as number) < 0)) return fail('invalid_request')
  if (preview && (op === 'publish' || op === 'cdn_purge' || op === 'firewall_enabled')) return fail('unavailable')
  if (!preview && kind && data.version !== null && !nativeVersion(data.version)) return fail('invalid_request')
  if (process.env.ORBIT_DATA === 'sample' && !preview) return fail('unavailable')

  try {
    // Resolve against storage, even if the provided view still contains a removed project.
    // The caller authenticates the view, but only the current role at write time grants access.
    const membership = await spaceMembershipCheck(view.user.id, space.slug, roles)
    const spaceKey = { pk: 'spaces-space#' + space.slug, sk: 'space' }
    if ((await get(spaceKey))?.id !== space.id) return fail('forbidden')
    const guards = [membership, check(spaceKey, '#id = :id', { values: { ':id': space.id } })]
    const projectPartition = 'workspace-projects#' + space.id
    let projectId: string | undefined
    if (data.id !== undefined) {
      const project = (await partition(projectPartition, 'project#')).find((row) => row.id === data.id)
      if (!project) return fail('not_found')
      projectId = project.id
      guards.push(check({ pk: projectPartition, sk: project.sk }, '#id = :id', { values: { ':id': data.id } }))
    }
    const admin = ADMINS.includes(space.role)
    const access = { firewall: admin, cdn: admin, content: preview ? EDITORS.includes(space.role) : admin }
    if (!projectId) {
      await transact(guards)
      return { mode: preview ? 'preview' : 'live', access, settings: null }
    }
    if (!preview) return await liveNetwork(view.user.id, projectId, op, kind, data, access, () => transact(guards))
    const key = { pk: 'workspace-network#' + space.id, sk: 'project#' + data.id }
    const item = await get(key)
    const settings: NetworkSettings = item?.settings ?? fresh()
    if (op !== 'read') {
      if (settings.version !== data.version) return fail('conflict')
      if (op === 'cdn' || op === 'cache') {
        if (typeof data.enabled !== 'boolean') return fail('invalid_request')
        settings[op] = data.enabled
      } else if (op === 'purge') {
        settings.purged = { path: pathOf(data.path), at: Date.now() }
      } else if (op === 'add' && kind) {
        if (settings[kind].length >= 30) return fail('conflict')
        const path = pathOf(data.path)
        const value =
          kind === 'firewall'
            ? data.value === 'allow' || data.value === 'block'
              ? data.value
              : fail('invalid_request')
            : kind === 'routing'
              ? pathOf(data.value)
              : destinationOf(data.value)
        if (settings[kind].some((rule) => rule.path === path)) return fail('conflict')
        settings[kind].push({ id: randomUUID(), path, value })
      } else if (op === 'remove' && kind) {
        if (typeof data.rule !== 'string' || !/^[a-f0-9-]{36}$/.test(data.rule)) return fail('invalid_request')
        if (!settings[kind].some((rule) => rule.id === data.rule)) return fail('not_found')
        settings[kind] = settings[kind].filter((rule) => rule.id !== data.rule)
      }
      settings.version = (settings.version ?? 0) + 1
      guards.push(
        put(
          { ...key, version: settings.version, settings },
          item ? { condition: '#version = :version', values: { ':version': data.version } } : { condition: 'attribute_not_exists(#pk)' },
        ),
      )
    }
    await transact(guards)
    return { mode: 'preview', access, settings }
  } catch (error) {
    if (error instanceof NetworkError) throw error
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
