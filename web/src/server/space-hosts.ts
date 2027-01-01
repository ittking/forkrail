import { randomBytes } from 'node:crypto'
import { resolveTxt } from 'node:dns/promises'

import { validDomain } from '../lib/domains.ts'
import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { control, type ControlRequest, type DnsRecord, type DomainView } from './control.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import {
  domainsOverlap,
  hostFor,
  nativeProjectHost,
  projectHostChallenge,
  projectHostChallenges,
  reservedWorkspaceDomain,
  saveDomainRegistry,
  workspaceDomainRegistry,
  workspaceProjects,
  type NativeDomainClaims,
  type ProjectDomainClaims,
} from './space-projects.ts'
import { Cancelled, check, get, partition, put, remove, transact, ttl } from './web-table.ts'

const readRoles: SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
const writeRoles: SpaceRole[] = ['owner', 'admin']
const projectId = /^prj-[a-f0-9]{32}$/
const errors = new Set(['forbidden', 'not_found', 'invalid_request', 'conflict', 'unavailable'])

type Challenge = { domain: string; record: string; value: string }
type Routing = {
  serving: boolean
  certificate: 'issued' | 'pending' | 'invalid' | 'renewal_failed'
  records: DnsRecord[]
}
export type SpaceHostsResult = {
  preview: boolean
  canManage: boolean
  projects: {
    id: string
    name: string
    defaultHost: string
    builtinHost?: string
    customHost: string | null
    pending: Challenge | null
    provisioning?: boolean
    defaultRouting?: Routing
    managedDefault?: boolean
    hasRoot?: boolean
    customRouting?: Routing
    routingUnavailable?: boolean
  }[]
}

// This workspace-only op intentionally stays out of the legacy dashboard's op parser.
type RemoveExpected = {
  action: 'domains'
  op: 'remove_expected'
  domain: string
  expected_project: string
}
type HostDependencies = {
  resolveTxt: typeof resolveTxt
  control: typeof control
}
const dependencies: HostDependencies = { resolveTxt, control }
const sampleMode = () => process.env.ORBIT_DATA === 'sample'
const previewEnabled = () => sampleMode() && process.env.ORBIT_SPACES === '1'

function domainName(value: unknown, preview: boolean) {
  if (typeof value !== 'string') throw Error('invalid_request')
  const domain = value.trim().toLowerCase().replace(/\.$/, '')
  if (domain.length > 208 || !validDomain(domain) || preview !== domain.endsWith('.test')) throw Error('invalid_request')
  if (reservedWorkspaceDomain(domain)) throw Error('conflict')
  return domain
}

function nativeRouting(result: DomainView): Routing {
  const state = result.certificate?.state
  return {
    serving: typeof result.serves === 'string' && /^[a-f0-9]{8}$/.test(result.serves),
    certificate: state === 'invalid' || state === 'renewal_failed' ? state : state === 'issued' && result.has_certificate ? 'issued' : 'pending',
    records: result.records
      .filter((record) => record.type === 'A' || record.type === 'CNAME')
      .map(({ type, fqdn, name, value, purpose, required }) => ({
        type,
        fqdn,
        name,
        value,
        purpose,
        required,
      })),
  }
}

async function nativeList(io: HostDependencies, uid: string, id: string) {
  const answer = await io.control<{ domains: DomainView[] }>(
    { action: 'domains', op: 'list', project: id },
    'workspace:' + uid,
    'dashboard',
    'member',
  )
  if (!answer.ok || !Array.isArray(answer.result.domains)) throw Error('unavailable')
  return answer.result.domains.filter((domain) => domain.project === id)
}

const productionDomain = (row: DomainView, name: string) => row.name === name && !row.redirect && !row.branch

async function ensureNativeDomain(io: HostDependencies, uid: string, id: string, domain: string) {
  const actor = 'workspace:' + uid
  const answer = await io.control<DomainView>({ action: 'domains', op: 'add', project: id, domain }, actor, 'dashboard', 'member')
  if (answer.ok && answer.result.project === id && productionDomain(answer.result, domain)) return
  // The add may already have committed. Confirm its exact target through a project-scoped read.
  const existing = await nativeList(io, uid, id)
  if (existing.some((row) => productionDomain(row, domain))) return
  if (!answer.ok && (answer.code === 'conflict' || /already (?:belongs|serves|is)/i.test(answer.error))) throw Error('conflict')
  throw Error('unavailable')
}

async function removeNativeDomain(io: HostDependencies, uid: string, id: string, domain: string) {
  const request: RemoveExpected = {
    action: 'domains',
    op: 'remove_expected',
    domain,
    expected_project: id,
  }
  const answer = await io.control<{ ok: boolean }>(request as unknown as ControlRequest, 'workspace:' + uid, 'dashboard', 'member')
  if (!answer.ok || answer.result.ok !== true) throw Error('unavailable')
}

async function authorize(view: SpaceView, write: boolean) {
  const space = view.current
  if (!space) throw Error('forbidden')
  const guard = await spaceMembershipCheck(view.user.id, space.slug, write ? writeRoles : readRoles)
  const authority = guard.ConditionCheck?.ExpressionAttributeValues
  if (authority?.[':space']?.S !== space.id) throw Error('forbidden')
  return {
    space,
    guard,
    manager: authority[':role']?.S === 'owner' || authority[':role']?.S === 'admin',
  }
}

/** Serialize native mutations per project across dashboard processes. */
async function withNativeHostWrite<T>(spaceId: string, id: string, conditions: Parameters<typeof transact>[0], action: () => Promise<T>) {
  const key = { pk: 'workspace-native-host-write#' + spaceId, sk: id }
  const token = randomBytes(16).toString('hex')
  await transact([...conditions, put({ ...key, token }, { condition: 'attribute_not_exists(#pk)' })])
  try {
    return await action()
  } finally {
    await transact([
      remove(key, {
        condition: '#token = :token',
        values: { ':token': token },
      }),
    ])
  }
}

function safeError(error: unknown): never {
  if (error instanceof Cancelled) {
    if (error.failed(0)) throw Error('forbidden')
    if (error.failed(1)) throw Error('not_found')
    throw Error('conflict')
  }
  if (error instanceof Error && errors.has(error.message)) throw error
  throw Error('unavailable')
}

/** Wrap native and workspace deletion in one guard so domain binding cannot start between them. */
export async function withProjectHostDeletion<T>(view: SpaceView, id: string, action: () => Promise<T>): Promise<T> {
  try {
    if (!projectId.test(id)) throw Error('invalid_request')
    const { space, guard } = await authorize(view, true)
    const pk = workspaceProjects(space.id)
    const project = (await partition(pk, 'project#')).find((row) => row.id === id)
    if (!project) throw Error('not_found')
    const snapshot = await get(workspaceDomainRegistry)
    const claims: ProjectDomainClaims = snapshot?.projectHosts ?? {}
    for (const claim of [snapshot?.nativeHosts?.[id], claims[id]]) if (claim && claim.spaceId !== space.id) throw Error('conflict')
    const exists = check({ pk, sk: project.sk }, '#id = :id', { values: { ':id': id } })
    return await withNativeHostWrite(space.id, id, [guard, exists, saveDomainRegistry(snapshot, snapshot?.domains ?? {}, claims)], action)
  } catch (error) {
    return safeError(error)
  }
}

/** Call after successful native production promotion, using the authenticated workspace view. */
export async function bindDefaultProjectHost(view: SpaceView, id: string, io = dependencies): Promise<string | null> {
  try {
    if (!projectId.test(id)) throw Error('invalid_request')
    const { space, guard } = await authorize(view, true)
    const pk = workspaceProjects(space.id)
    const project = (await partition(pk, 'project#')).find((row) => row.id === id)
    if (!project) throw Error('not_found')
    const snapshot = await get(workspaceDomainRegistry)
    const domains: Record<string, string> = snapshot?.domains ?? {}
    const root = domains[space.id]
    if (!root) {
      await transact([guard, check({ pk, sk: project.sk }, '#id = :id AND attribute_not_exists(#deleting)', { values: { ':id': id } })])
      return sampleMode() ? null : nativeProjectHost(id)
    }
    const domain = hostFor({ ...space, domain: root }, project.name)
    if (!validDomain(domain)) throw Error('invalid_request')
    const exists = check({ pk, sk: project.sk }, '#id = :id AND attribute_not_exists(#deleting)', {
      values: { ':id': id },
    })
    if (sampleMode()) {
      await transact([guard, exists])
      return null
    }
    const nativeHosts: NativeDomainClaims = {
      ...(snapshot?.nativeHosts ?? {}),
    }
    const previous = nativeHosts[id]
    if (previous && (previous.spaceId !== space.id || (previous.defaultHost && previous.defaultHost.domain !== domain))) throw Error('conflict')
    const claims: ProjectDomainClaims = snapshot?.projectHosts ?? {}
    if (
      [...Object.values(claims), ...Object.values(nativeHosts).flatMap((entry) => (entry.custom ? [entry.custom] : []))].some((claim) =>
        domainsOverlap(claim.domain, domain),
      )
    )
      throw Error('conflict')
    nativeHosts[id] = {
      ...previous,
      spaceId: space.id,
      defaultHost: { domain },
    }
    await withNativeHostWrite(space.id, id, [guard, exists, saveDomainRegistry(snapshot, domains, claims, nativeHosts)], () =>
      ensureNativeDomain(io, view.user.id, id, domain),
    )
    return domain
  } catch (error) {
    return safeError(error)
  }
}

export async function handleHosts(
  view: SpaceView,
  data: Record<string, unknown>,
  io = dependencies,
): Promise<SpaceHostsResult | { ok: true } | Challenge> {
  try {
    const { op, id } = data
    if (op !== 'list' && op !== 'add' && op !== 'verify' && op !== 'remove' && op !== 'bindDefault' && op !== 'removeDefault')
      throw Error('invalid_request')
    if ((id !== undefined && (typeof id !== 'string' || !projectId.test(id))) || (op !== 'list' && id === undefined)) throw Error('invalid_request')
    const { space, guard, manager } = await authorize(view, op !== 'list')
    const pk = workspaceProjects(space.id)
    const projects = (await partition(pk, 'project#')).filter((p) => typeof p.id === 'string' && projectId.test(p.id))
    const project = id === undefined ? undefined : projects.find((row) => row.id === id)
    if (id !== undefined && !project) throw Error('not_found')
    const preview = previewEnabled()
    const live = !sampleMode()
    if (!preview && !live && op !== 'list') throw Error('unavailable')

    const snapshot = await get(workspaceDomainRegistry)
    const domains: Record<string, string> = snapshot?.domains ?? {}
    const claims: ProjectDomainClaims = { ...(snapshot?.projectHosts ?? {}) }
    const nativeHosts: NativeDomainClaims = {
      ...(snapshot?.nativeHosts ?? {}),
    }
    if (op === 'list') {
      const pending = (preview || live) && manager ? await partition(projectHostChallenges(space.id), '') : []
      await transact([guard])
      return {
        preview,
        canManage: (preview || live) && manager,
        projects: await Promise.all(
          (project ? [project] : projects).map(async (row) => {
            const native = live && nativeHosts[row.id]?.spaceId === space.id ? nativeHosts[row.id] : undefined
            const saved = pending.find((item) => item.sk === row.id && (item.expires > Date.now() || item.value === native?.custom?.proof))
            const custom = claims[row.id]
            const customHost = (preview || live) && custom?.spaceId === space.id ? custom.domain : null
            const root = domains[space.id] ?? null
            const defaultHost = live && !root ? nativeProjectHost(row.id) : hostFor({ ...space, domain: root }, row.name)
            const result = {
              id: row.id,
              name: row.name,
              defaultHost,
              customHost,
              pending: saved
                ? {
                    domain: saved.domain,
                    record: saved.record,
                    value: saved.value,
                  }
                : null,
              ...(native?.custom && !customHost ? { provisioning: true } : {}),
              ...(live && root
                ? {
                    hasRoot: true,
                    managedDefault: Boolean(native?.defaultHost),
                    builtinHost: nativeProjectHost(row.id),
                  }
                : {}),
            }
            if (!live || (!native?.defaultHost && !customHost)) return result
            try {
              const observed = await nativeList(io, view.user.id, row.id)
              const defaultRoute = native?.defaultHost?.domain === defaultHost && observed.find((item) => productionDomain(item, defaultHost))
              const customRoute = customHost && observed.find((item) => productionDomain(item, customHost))
              return {
                ...result,
                ...(defaultRoute ? { defaultRouting: nativeRouting(defaultRoute) } : {}),
                ...(customRoute ? { customRouting: nativeRouting(customRoute) } : {}),
              }
            } catch {
              return { ...result, routingUnavailable: true }
            }
          }),
        ),
      }
    }

    if (!project || typeof id !== 'string') throw Error('not_found')
    const exists = check({ pk, sk: project.sk }, '#id = :id AND attribute_not_exists(#deleting)', {
      values: { ':id': id },
    })
    const key = projectHostChallenge(space.id, id)
    const intent = nativeHosts[id]
    if ((intent && intent.spaceId !== space.id) || (claims[id] && claims[id].spaceId !== space.id)) throw Error('conflict')
    if (op === 'bindDefault') {
      if (!live) throw Error('unavailable')
      await bindDefaultProjectHost(view, id, io)
      return { ok: true }
    }
    if (op === 'remove' || op === 'removeDefault') {
      const defaultHost = op === 'removeDefault'
      if (defaultHost && !live) throw Error('unavailable')
      const target = defaultHost ? intent?.defaultHost?.domain : (intent?.custom?.domain ?? claims[id]?.domain)
      if (!live || !target) {
        if (!defaultHost) {
          delete claims[id]
          await transact([guard, exists, saveDomainRegistry(snapshot, domains, claims), remove(key)])
        } else {
          await transact([guard, exists])
        }
        return { ok: true }
      }
      await withNativeHostWrite(space.id, id, [guard, exists, saveDomainRegistry(snapshot, domains, claims)], async () => {
        await removeNativeDomain(io, view.user.id, id, target)
        const current = await get(workspaceDomainRegistry)
        const currentClaims: ProjectDomainClaims = {
          ...(current?.projectHosts ?? {}),
        }
        const currentNative: NativeDomainClaims = {
          ...(current?.nativeHosts ?? {}),
        }
        const next = { ...currentNative[id] }
        if (defaultHost) delete next.defaultHost
        else {
          delete next.custom
          delete currentClaims[id]
        }
        if (next.defaultHost || next.custom) currentNative[id] = next
        else delete currentNative[id]
        const latest = await authorize(view, true)
        await transact([
          latest.guard,
          exists,
          saveDomainRegistry(current, current?.domains ?? {}, currentClaims, currentNative),
          ...(!defaultHost ? [remove(key)] : []),
        ])
      })
      return { ok: true }
    }

    if (live && claims[id]) {
      if (op === 'add') throw Error('conflict')
      await transact([guard, exists])
      return { ok: true }
    }
    const saved = op === 'verify' ? await get(key) : null
    const reserved = intent?.custom
    if (op === 'verify' && !reserved && (!saved || saved.expires <= Date.now())) throw Error('invalid_request')
    if (op === 'add' && reserved) throw Error('conflict')
    const domain = domainName(op === 'verify' ? (reserved?.domain ?? saved?.domain) : data.domain, preview)
    if (
      Object.values(domains).some((root) => domainsOverlap(root, domain)) ||
      Object.entries(claims).some(([other, claim]) => other !== id && domainsOverlap(claim.domain, domain)) ||
      Object.entries(nativeHosts).some(([other, claim]) => other !== id && claim.custom && domainsOverlap(claim.custom.domain, domain))
    )
      throw Error('conflict')

    if (op === 'add') {
      const record = '_orbit.' + domain
      const value = 'orbit-verification=' + randomBytes(24).toString('hex')
      const expires = Date.now() + 86_400_000
      await transact([
        guard,
        exists,
        saveDomainRegistry(snapshot, domains, claims),
        put({ ...key, domain, record, value, expires, ttl: ttl(expires) }),
      ])
      return { domain, record, value }
    }

    if (preview) {
      claims[id] = { spaceId: space.id, domain }
      await transact([
        guard,
        exists,
        saveDomainRegistry(snapshot, domains, claims),
        remove(key, {
          condition: '#value = :value',
          values: { ':value': saved?.value },
        }),
      ])
      return { ok: true }
    }

    const conditions = [guard, exists]
    if (!reserved) {
      // Resolve only the TXT name generated by the server. Each answer can be split into chunks.
      const record = '_orbit.' + domain
      const value = saved?.value
      if (typeof value !== 'string' || saved?.record !== record) throw Error('invalid_request')
      const answers = await io.resolveTxt(record).catch(() => [])
      if (!answers.some((parts) => parts.join('') === value)) throw Error('invalid_request')
      nativeHosts[id] = {
        ...intent,
        spaceId: space.id,
        custom: { domain, proof: value },
      }
      conditions.push(
        check(key, '#value = :value AND #expires > :now', {
          values: { ':value': value, ':now': Date.now() },
        }),
      )
    }
    conditions.push(saveDomainRegistry(snapshot, domains, claims, nativeHosts))
    await withNativeHostWrite(space.id, id, conditions, async () => {
      await ensureNativeDomain(io, view.user.id, id, domain)
      // Keep uncertain native writes reserved. Retry confirms the target before publishing the alias.
      const current = await get(workspaceDomainRegistry)
      const currentClaims: ProjectDomainClaims = {
        ...(current?.projectHosts ?? {}),
      }
      currentClaims[id] = { spaceId: space.id, domain }
      const latest = await authorize(view, true)
      await transact([latest.guard, exists, saveDomainRegistry(current, current?.domains ?? {}, currentClaims), remove(key)])
    })
    return { ok: true }
  } catch (error) {
    return safeError(error)
  }
}
