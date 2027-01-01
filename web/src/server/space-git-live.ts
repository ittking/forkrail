import { randomUUID } from 'node:crypto'
import type { TransactWriteItem } from '@aws-sdk/client-dynamodb'
import { nativeGit, gitActor, type NativeGit, type ScopedGitCommand } from './space-git-native.ts'
import { Cancelled, check, get, partition, put, remove, transact, type Key, type Item } from './web-table.ts'

const revision = /^[a-f0-9]{32}$/
const repoPattern = /^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i
const idPattern = /^prj-[a-f0-9]{32}$/
export const gitNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
export const gitProjectId = (value: unknown): value is string => typeof value === 'string' && value.length === 36 && idPattern.test(value)
export const gitConnectionKey = (spaceId: string, projectId: string): Key => ({
  pk: 'workspace-git-live#' + spaceId,
  sk: 'project#' + projectId,
})
const grantKey = (spaceId: string, repository: string): Key => ({
  pk: 'workspace-git-grants#' + spaceId,
  sk: 'repo#' + repository.toLowerCase(),
})
export class LiveGitError extends Error {}
const fail = (message: string): never => {
  throw new LiveGitError(message)
}

export type GitGrant = Key & {
  tokenId?: string
  repository: string
  repositoryId: number
  installationId: number
  revision: string
}
export type LiveGitLink = {
  tokenId?: string
  interval?: number
  lastSha?: string
  projectId: string
  repository: string
  repositoryId: number
  installationId: number
  grantRevision: string
  branch: string
  directory: string
  revision: string
  updated: number
  uid: string
  source: 'connect' | 'import'
  phase: 'active' | 'pending'
}
type Desired = Pick<LiveGitLink, 'repository' | 'branch' | 'directory' | 'source'>

export async function gitGrant(spaceId: string, repository: string): Promise<GitGrant | null> {
  if (!repoPattern.test(repository)) return null
  const key = grantKey(spaceId, repository)
  const row = await get(key)
  if (
    !row ||
    row.pk !== key.pk ||
    row.sk !== key.sk ||
    row.enabled !== true ||
    typeof row.repository !== 'string' ||
    row.repository.toLowerCase() !== repository.toLowerCase() ||
    !repoPattern.test(row.repository) ||
    !gitNumber(row.repositoryId) ||
    !(row.tokenId === undefined
      ? gitNumber(row.installationId)
      : row.installationId === 0 && typeof row.tokenId === 'string' && revision.test(row.tokenId)) ||
    typeof row.revision !== 'string' ||
    !revision.test(row.revision)
  )
    return null
  return {
    ...key,
    ...(row.tokenId ? { tokenId: row.tokenId } : {}),
    repository: row.repository,
    repositoryId: row.repositoryId,
    installationId: row.installationId,
    revision: row.revision,
  }
}

export const grantCheck = (grant: GitGrant) =>
  check(
    { pk: grant.pk, sk: grant.sk },
    '#enabled = :yes AND #revision = :rev AND #repositoryId = :repo AND #installationId = :install AND #repository = :name',
    {
      values: {
        ':yes': true,
        ':rev': grant.revision,
        ':repo': grant.repositoryId,
        ':install': grant.installationId,
        ':name': grant.repository,
      },
    },
  )

export function liveLink(row: Item | null, key: Key): LiveGitLink | null {
  if (
    !row ||
    row.pk !== key.pk ||
    row.sk !== key.sk ||
    !gitProjectId(row.projectId) ||
    row.sk !== 'project#' + row.projectId ||
    !gitNumber(row.repositoryId) ||
    !(row.tokenId === undefined
      ? gitNumber(row.installationId)
      : row.installationId === 0 && typeof row.tokenId === 'string' && revision.test(row.tokenId)) ||
    typeof row.repository !== 'string' ||
    !repoPattern.test(row.repository) ||
    typeof row.revision !== 'string' ||
    !revision.test(row.revision) ||
    typeof row.grantRevision !== 'string' ||
    !revision.test(row.grantRevision) ||
    typeof row.branch !== 'string' ||
    typeof row.directory !== 'string' ||
    typeof row.uid !== 'string' ||
    !Number.isFinite(row.updated) ||
    (row.phase !== 'active' && row.phase !== 'pending') ||
    (row.source !== 'connect' && row.source !== 'import')
  )
    return null
  return {
    ...(row.tokenId ? { tokenId: row.tokenId, interval: row.interval, lastSha: row.lastSha } : {}),
    projectId: row.projectId,
    repository: row.repository,
    repositoryId: row.repositoryId,
    installationId: row.installationId,
    branch: row.branch,
    directory: row.directory,
    grantRevision: row.grantRevision,
    revision: row.revision,
    updated: row.updated,
    uid: row.uid,
    source: row.source,
    phase: row.phase,
  }
}

export function matchesGitGrant(link: LiveGitLink, grant: GitGrant) {
  return (
    link.tokenId === grant.tokenId &&
    link.repository === grant.repository &&
    link.repositoryId === grant.repositoryId &&
    link.installationId === grant.installationId &&
    link.grantRevision === grant.revision
  )
}

export async function listLiveGit(spaceId: string, allowed: Set<string>, project?: string) {
  const pk = 'workspace-git-live#' + spaceId
  const rows = project ? [await get(gitConnectionKey(spaceId, project))] : await partition(pk, 'project#')
  const links = rows.flatMap((row) => {
    const link = row && liveLink(row, { pk, sk: row.sk })
    return link && allowed.has(link.projectId) ? [link] : []
  })
  const listed = await Promise.all(
    links.map(async (link) => {
      const grant = await gitGrant(spaceId, link.repository)
      if (!grant || !matchesGitGrant(link, grant)) return null
      const { projectId, repository, branch, directory, source, updated, revision, phase } = link
      return {
        projectId,
        repository,
        branch,
        directory,
        source,
        updated,
        revision,
        phase,
        lastPreview: null,
        ...(link.tokenId
          ? {
              tokenId: link.tokenId,
              interval: link.interval,
              lastSha: link.lastSha,
            }
          : {}),
      }
    }),
  )
  return listed.filter((link) => link !== null)
}

export function liveGitVersion(rev: string, phase: LiveGitLink['phase'] = 'active') {
  return {
    condition: '#revision = :revision AND #phase = :phase',
    values: { ':revision': rev, ':phase': phase },
  }
}

export async function checkGitTxn(items: TransactWriteItem[]) {
  try {
    await transact(items)
  } catch (error) {
    if (error instanceof Cancelled) {
      if (error.failed(0) || error.failed(1)) fail('forbidden')
      if (error.failed(2)) fail('not_found')
      fail('conflict')
    }
    fail('unavailable')
  }
}

export async function mutateLiveGit(
  input: {
    spaceId: string
    slug: string
    project: string
    projectName: string
    uid: string
    checks: TransactWriteItem[]
    op: 'connect' | 'import' | 'update' | 'disconnect'
    interval?: unknown
    expected?: unknown
    desired?: Desired
  },
  native: NativeGit = nativeGit,
) {
  const { spaceId, slug, project, projectName, uid, checks, op, expected, desired } = input
  const key = gitConnectionKey(spaceId, project)
  const raw = await get(key)
  const previous = liveLink(raw, key)
  if (raw && !previous) return fail('unavailable')
  if (op === 'connect' || op === 'import') {
    if (previous) return fail('conflict')
  } else {
    if (!previous) return fail('not_found')
    if (typeof expected !== 'string' || !revision.test(expected)) return fail('invalid_request')
    if (expected !== previous.revision || previous.phase !== 'active') return fail('conflict')
  }
  const repository = previous?.repository ?? desired?.repository
  const grant = repository && (await gitGrant(spaceId, repository))
  if (!grant || (previous && !matchesGitGrant(previous, grant))) return fail('forbidden')
  const actor = gitActor(uid)
  if (!grant.tokenId && !(await native.capable(actor))) return fail('unavailable')
  const connection = {
    ...key,
    projectId: project,
    repository: grant.repository,
    repositoryId: grant.repositoryId,
    installationId: grant.installationId,
    grantRevision: grant.revision,
    branch: desired?.branch ?? previous!.branch,
    directory: desired?.directory ?? previous!.directory,
    uid,
    source: previous?.source ?? desired!.source,
    updated: Date.now(),
    revision: randomUUID().replaceAll('-', ''),
  }
  if (grant.tokenId) {
    const { savePatLink } = await import('./space-pat-deploy.ts')
    return savePatLink(spaceId, slug, { ...connection, phase: 'active' }, grant, checks, op, input.interval, previous)
  }
  // Publish a pending row before touching native state; the webhook never dispatches on it.
  await checkGitTxn([
    ...checks,
    grantCheck(grant),
    put({ ...connection, phase: 'pending' }, previous ? liveGitVersion(previous.revision) : { condition: 'attribute_not_exists(#pk)' }),
  ])
  const workspace_guard = {
    workspace_id: spaceId,
    workspace_slug: slug,
    project_name: projectName,
    revision: connection.revision,
    repository_id: grant.repositoryId,
    installation_id: grant.installationId,
  }
  const request: ScopedGitCommand =
    op === 'disconnect'
      ? { action: 'git_disconnect', project, workspace_guard }
      : {
          action: 'git_connect',
          project,
          repo: grant.repository,
          branch: connection.branch,
          root: connection.directory || undefined,
          workspace_guard,
        }

  // A failed or ambiguous native reply leaves the pending row locked for reconciliation.
  const reply = await native.run(request, actor)
  if (!reply.ok || !reply.result || typeof reply.result !== 'object' || !('project' in reply.result) || reply.result.project !== project)
    return fail('unavailable')
  if (op !== 'disconnect') {
    const linked = 'git' in reply.result ? (reply.result.git as Record<string, unknown> | null) : null
    if (
      !linked ||
      linked.workspace_id !== spaceId ||
      linked.repo_id !== grant.repositoryId ||
      linked.installation_id !== grant.installationId ||
      linked.repo !== grant.repository ||
      linked.production_branch !== connection.branch ||
      (linked.root ?? '') !== connection.directory
    )
      return fail('unavailable')
  }
  await checkGitTxn([
    ...checks,
    grantCheck(grant),
    op === 'disconnect'
      ? remove(key, liveGitVersion(connection.revision, 'pending'))
      : put({ ...connection, phase: 'active' }, liveGitVersion(connection.revision, 'pending')),
  ])
  return { disconnected: op === 'disconnect' }
}
