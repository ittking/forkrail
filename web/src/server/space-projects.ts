import { randomBytes, randomUUID } from 'node:crypto'
import { resolveTxt } from 'node:dns/promises'
import { validDomain } from '../lib/domains.ts'
import type { SpaceSummary, SpaceProject } from '../lib/spaces.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { appsDomain, publicOrigin, consoleOrigin } from './site.ts'
import { Cancelled, get, partition, put, remove, transact, type Item } from './web-table.ts'

export const workspaceDomainRegistry = { pk: 'workspace-domains', sk: 'verified' }
const roots = workspaceDomainRegistry
const pending = (id: string) => ({ pk: 'workspace-challenge', sk: id })
export const workspaceProjects = (id: string) => 'workspace-projects#' + id
const projects = workspaceProjects
export const projectHostChallenges = (spaceId: string) => 'workspace-project-dns#' + spaceId
export const projectHostChallenge = (spaceId: string, projectId: string) => ({ pk: projectHostChallenges(spaceId), sk: projectId })
const above = (a: string, b: string) => a === b || b.endsWith('.' + a)
export const domainsOverlap = (a: string, b: string) => above(a, b) || above(b, a)
const overlaps = domainsOverlap

export type ProjectDomainClaims = Record<string, { spaceId: string; domain: string }>
export type NativeDomainClaims = Record<
  string,
  {
    spaceId: string
    custom?: { domain: string; proof: string }
    defaultHost?: { domain: string }
  }
>

/** Workspace roots and project aliases share a revision so competing claims cannot both commit. */
export function saveDomainRegistry(
  snapshot: Item | null,
  domains: Record<string, string>,
  projectHosts: ProjectDomainClaims,
  nativeHosts: NativeDomainClaims = snapshot?.nativeHosts ?? {},
) {
  const revision = snapshot?.revision ?? 0
  return put(
    { ...roots, domains, projectHosts, nativeHosts, revision: revision + 1 },
    snapshot ? { condition: '#revision = :rev', values: { ':rev': revision } } : { condition: 'attribute_not_exists(#pk)' },
  )
}

export function reservedWorkspaceDomain(domain: string) {
  return [appsDomain, new URL(publicOrigin).hostname, new URL(consoleOrigin ?? 'https://console.orbit.oopc.cc').hostname].some((reserved) =>
    overlaps(domain, reserved),
  )
}

export async function domainMap(): Promise<Record<string, string>> {
  return (await get(roots))?.domains ?? {}
}

export async function pendingDomain(space: SpaceSummary | null) {
  if (space?.role !== 'owner') return undefined
  const row = await get(pending(space.id))
  if (!row || row.expires <= Date.now()) return undefined
  return { domain: String(row.domain), record: String(row.record), value: String(row.token) }
}

export async function domainChange(uid: string, space: SpaceSummary, value: unknown, verify: boolean) {
  const guard = await spaceMembershipCheck(uid, space.slug, ['owner'])
  if (guard.ConditionCheck?.ExpressionAttributeValues?.[':space']?.S !== space.id) throw new Error('forbidden')
  if (!verify && typeof value !== 'string') throw new Error('invalid_domain')
  const key = pending(space.id)
  const challenge = verify ? await get(key) : null
  if (verify && (!challenge || challenge.expires <= Date.now())) throw new Error('invalid_domain')
  const domain: string = verify ? challenge!.domain : (value as string).trim().toLowerCase().replace(/\.$/, '')
  if (domain) {
    if (!validDomain(domain) || domain.length > 208 || !/^[a-z0-9.-]+$/.test(domain) || !/[a-z]/.test(domain.split('.').at(-1)!))
      throw new Error('invalid_domain')
    if (reservedWorkspaceDomain(domain)) throw new Error('reserved_domain')
  }
  const snapshot = await get(roots)
  const domains: Record<string, string> = snapshot?.domains ?? {}
  const projectHosts: ProjectDomainClaims = snapshot?.projectHosts ?? {}
  if (domain && Object.entries(domains).some(([id, existing]) => id !== space.id && overlaps(domain, existing)))
    throw new Error('domain_taken')
  const nativeHosts: NativeDomainClaims = snapshot?.nativeHosts ?? {}
  if (
    domain &&
    [
      ...Object.values(projectHosts).map((claim) => claim.domain),
      ...Object.values(nativeHosts).flatMap((claim) => (claim.custom ? [claim.custom.domain] : [])),
    ].some((claimed) => overlaps(domain, claimed))
  )
    throw new Error('domain_taken')
  if (domain && !verify) {
    const record = '_orbit.' + domain
    const token = 'orbit-verification=' + randomBytes(24).toString('hex')
    await transact([guard, put({ ...key, domain, record, token, expires: Date.now() + 86_400_000 })])
    return { record, value: token }
  }
  // A verified root stays reserved while its native routes may still serve projects.
  if (domain !== (domains[space.id] ?? '') && Object.values(nativeHosts).some((claim) => claim.spaceId === space.id && claim.defaultHost))
    throw new Error('conflict')
  if (challenge) {
    const records =
      process.env.ORBIT_DATA === 'sample'
        ? domain.endsWith('.test')
          ? [[challenge.token]]
          : []
        : await resolveTxt(challenge.record).catch(() => [])
    if (!records.some((parts) => parts.join('') === challenge.token)) throw new Error('dns_pending')
    domains[space.id] = domain
  } else delete domains[space.id]
  try {
    await transact([
      guard,
      saveDomainRegistry(snapshot, domains, projectHosts),
      remove(key, challenge ? { condition: '#token = :t', values: { ':t': challenge.token } } : {}),
    ])
  } catch (e) {
    if (e instanceof Cancelled) throw new Error('conflict')
    throw e
  }
  return {}
}

export function hostFor(space: SpaceSummary, name: string) {
  return space.domain ? name + '.' + space.domain : name + '-' + space.slug + '.' + appsDomain
}

/** The built-in VPS host follows native production; the prefixed label is preview-only. */
export function nativeProjectHost(id: string) {
  return id + '.' + appsDomain
}

export async function listProjects(space: SpaceSummary): Promise<SpaceProject[]> {
  const rows = await partition(projects(space.id), 'project#')
  return rows.map(({ id, name, created, deleting }) => ({
    id,
    name,
    created,
    ...(deleting ? { deleting: true } : {}),
    host: hostFor(space, name),
  }))
}

export async function createProject(uid: string, space: SpaceSummary, raw: unknown, provision = false) {
  if (space.role === 'viewer') throw new Error('forbidden')
  const name = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 40 || name.length + space.slug.length > 62) throw new Error('invalid_name')
  const id = 'prj-' + randomUUID().replaceAll('-', '')
  const created = Date.now()
  const host = hostFor(space, name)
  // foo-bar + baz and foo + bar-baz would otherwise receive the same fallback address.
  const fallback = hostFor({ ...space, domain: null }, name)
  const claim = { pk: 'workspace-project-claim#' + space.id, sk: name }
  const ownsClaim = { condition: '#id = :id', values: { ':id': id } }
  if (provision) {
    const key = { pk: projects(space.id), sk: 'project#' + name }
    const { check } = await import('./web-table.ts')
    try {
      await transact([
        await spaceMembershipCheck(uid, space.slug, ['owner', 'admin', 'developer']),
        check(key, 'attribute_not_exists(#pk)'),
        check({ pk: 'workspace-host', sk: fallback }, 'attribute_not_exists(#pk)'),
        put(
          { ...claim, id, expires: Date.now() + 900000 },
          { condition: 'attribute_not_exists(#pk) OR #expires < :now', values: { ':now': Date.now() } },
        ),
      ])
    } catch (e) {
      if (e instanceof Cancelled) throw Error('project_taken')
      throw e
    }
    try {
      await (await import('./space-native.ts')).nativeProject(uid, id, 'project_new')
    } catch (e) {
      await transact([remove(claim, ownsClaim)]).catch(() => {})
      throw e
    }
  }
  try {
    await transact([
      await spaceMembershipCheck(uid, space.slug, ['owner', 'admin', 'developer']),
      ...(provision ? [remove(claim, ownsClaim)] : []),
      put({ pk: projects(space.id), sk: 'project#' + name, id, name, created }, { condition: 'attribute_not_exists(#pk)' }),
      put({ pk: 'workspace-host', sk: fallback, space: space.id, id }, { condition: 'attribute_not_exists(#pk)' }),
    ])
  } catch (e) {
    if (e instanceof Cancelled) throw new Error('project_taken')
    throw e
  }
  return { id, name, created, host }
}

export async function deleteProject(uid: string, space: SpaceSummary, id: unknown, cleaned = false) {
  const guard = await spaceMembershipCheck(uid, space.slug, ['owner', 'admin'])
  if (guard.ConditionCheck?.ExpressionAttributeValues?.[':space']?.S !== space.id) throw new Error('forbidden')
  const found = (await listProjects(space)).find((p) => p.id === id)
  if (!found) throw new Error('not_found')
  const condition = cleaned
    ? { condition: '#id = :id AND #deleting = :yes', values: { ':id': id, ':yes': true } }
    : { condition: '#id = :id', values: { ':id': id } }
  const preview = process.env.ORBIT_DATA === 'sample' && process.env.ORBIT_SPACES === '1'
  const snapshot = await get(roots)
  const nativeHosts: NativeDomainClaims = { ...snapshot?.nativeHosts }
  if (!cleaned && !preview && (nativeHosts[found.id] || snapshot?.projectHosts?.[found.id])) throw new Error('conflict')
  const projectHosts: ProjectDomainClaims = { ...(snapshot?.projectHosts ?? {}) }
  for (const claim of [nativeHosts[found.id], projectHosts[found.id]]) if (claim && claim.spaceId !== space.id) throw Error('conflict')
  delete nativeHosts[found.id]
  delete projectHosts[found.id]
  await transact([
    guard,
    remove({ pk: projects(space.id), sk: 'project#' + found.name }, condition),
    remove(
      { pk: 'workspace-host', sk: hostFor({ ...space, domain: null }, found.name) },
      { condition: '#id = :id', values: { ':id': id } },
    ),
    remove({ pk: 'workspace-network#' + space.id, sk: 'project#' + found.id }),
    saveDomainRegistry(snapshot, snapshot?.domains ?? {}, projectHosts, nativeHosts),
    remove(projectHostChallenge(space.id, found.id)),
  ])
}
