import { buildsUnavailable } from './place.ts'
import { randomUUID } from 'node:crypto'
import { branchProblem } from '../lib/git.ts'
import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { checkGitTxn, gitProjectId, listLiveGit, LiveGitError, mutateLiveGit } from './space-git-live.ts'
import { gitActor, nativeGit } from './space-git-native.ts'
import { Cancelled, check, get, partition, put, remove, transact, type Item } from './web-table.ts'

type Code = 'build_unavailable' | 'forbidden' | 'not_found' | 'invalid_request' | 'conflict' | 'unavailable'
class GitError extends Error {}
function fail(code: Code): never {
  throw new GitError(code)
}

const token = /^[a-f0-9]{32}$/
const newRevision = () => randomUUID().replaceAll('-', '')
const projectName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const readers: SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
const managers: SpaceRole[] = ['owner', 'admin']
const pushers: SpaceRole[] = ['owner', 'admin', 'developer']

// Keep only a repository identifier, never an arbitrary remote URL or its credentials.
export function repoOf(value: unknown) {
  if (typeof value !== 'string' || value.length > 180) fail('invalid_request')
  const text = value.trim()
  const repo = /^https:\/\/github\.com\//i.test(text) ? text.replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '') : text
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repo)) fail('invalid_request')
  return repo
}

export function branchOf(value: unknown) {
  if (
    typeof value !== 'string' ||
    !value ||
    branchProblem(value) ||
    value.startsWith('-') ||
    value.startsWith('refs/') ||
    value.endsWith('.') ||
    value.includes('@{') ||
    value === '@' ||
    value.split('/').some((p) => p.startsWith('.') || p.endsWith('.lock'))
  )
    fail('invalid_request')
  return value
}

export function directoryOf(value: unknown) {
  if (typeof value !== 'string' || value.length > 240) fail('invalid_request')
  const text = value.trim()
  if (text === '' || text === '.' || text === './') return ''
  const path = text.replace(/^\.\//, '').replace(/\/$/, '')
  if (path.split('/').some((p) => !/^[\p{L}\p{N}_. -]+$/u.test(p) || p === '.' || p === '..' || p.toLowerCase() === '.git')) {
    fail('invalid_request')
  }
  return path
}

function connection(row: Item, id: string) {
  if (
    row.projectId !== id ||
    row.sk !== 'project#' + id ||
    typeof row.revision !== 'string' ||
    !token.test(row.revision) ||
    !Number.isFinite(row.updated) ||
    (row.source !== 'connect' && row.source !== 'import')
  )
    fail('unavailable')
  const last = row.lastPreview
  return {
    projectId: id,
    repository: repoOf(row.repository),
    branch: branchOf(row.branch),
    directory: directoryOf(row.directory),
    source: row.source as 'connect' | 'import',
    updated: row.updated as number,
    revision: row.revision as string,
    lastPreview: last
      ? {
          branch: branchOf(last.branch),
          at: Number.isFinite(last.at) ? Number(last.at) : 0,
          simulated: true as const,
        }
      : null,
  }
}

export async function handleGit(view: SpaceView, data: Record<string, unknown>, auto = false) {
  try {
    const space = view.current
    if (!space || (data.slug !== undefined && data.slug !== space.slug)) fail('forbidden')
    const { op, id } = data
    if (typeof op !== 'string' || !['list', 'deploy', 'connect', 'import', 'update', 'disconnect', 'push_preview'].includes(op))
      fail('invalid_request')
    if ((op !== 'list' || id !== undefined) && !gitProjectId(id)) fail('invalid_request')
    const roles = op === 'list' ? readers : op === 'push_preview' ? pushers : managers
    if (!roles.includes(space.role)) fail('forbidden')
    const membership = await spaceMembershipCheck(view.user.id, space.slug, roles).catch((error: unknown) => {
      if (error instanceof Error && ['forbidden', 'not_found'].includes(error.message)) fail('forbidden')
      fail('unavailable')
    })
    if (membership.ConditionCheck?.ExpressionAttributeValues?.[':space']?.S !== space.id) fail('forbidden')
    const workspace = check({ pk: 'spaces-space#' + space.slug, sk: 'space' }, '#id = :id', { values: { ':id': space.id } })
    await checkGitTxn([membership, workspace])
    const projectPk = 'workspace-projects#' + space.id
    const projects = (await partition(projectPk, 'project#')).filter(
      (p) =>
        p.pk === projectPk &&
        gitProjectId(p.id) &&
        typeof p.name === 'string' &&
        p.name.length <= 40 &&
        projectName.test(p.name) &&
        p.sk === 'project#' + p.name,
    )
    const project = id === undefined ? undefined : projects.find((p) => p.id === id)
    if (id !== undefined && !project) fail('not_found')

    if (op === 'deploy' && process.env.ORBIT_DATA === 'sample') fail('unavailable')
    const preview = process.env.ORBIT_DATA === 'sample' && process.env.ORBIT_SPACES === '1'
    const projectCheck = (p: Item) =>
      check({ pk: projectPk, sk: p.sk }, '#id = :id AND attribute_not_exists(#deleting)', {
        values: { ':id': p.id },
      })
    const checkListed = async () => {
      const selected = project ? [project] : projects
      for (let i = 0; i < Math.max(selected.length, 1); i += 98) {
        await checkGitTxn([membership, workspace, ...selected.slice(i, i + 98).map(projectCheck)])
      }
    }
    if (!preview && process.env.ORBIT_DATA !== 'sample') {
      const hasToken = (await partition('workspace-pat#' + space.id, 'token#')).length > 0
      if (op === 'list') {
        const available = hasToken || (await nativeGit.capable(gitActor(view.user.id)).catch(() => false))
        const allowed = new Set<string>(project ? [project.id] : projects.map((p) => p.id))
        const connections = available ? await listLiveGit(space.id, allowed, project?.id) : []
        await checkListed()
        return { preview: false, available, connections }
      }
      if (!project) fail('not_found')
      if (op === 'deploy') {
        if (buildsUnavailable()) fail('build_unavailable')
        const { runPatDeploy } = await import('./space-pat-deploy.ts')
        return await runPatDeploy(view, project.id, data.revision, [membership, workspace, projectCheck(project)], auto)
      }
      if (!hasToken && process.env.ORBIT_WORKSPACE_GIT !== '1') fail('unavailable')
      if (op !== 'connect' && op !== 'import' && op !== 'update' && op !== 'disconnect') fail('unavailable')
      const desired =
        op === 'disconnect'
          ? undefined
          : {
              repository: op === 'update' ? '' : repoOf(data.repository),
              branch: branchOf(data.branch ?? (op === 'update' ? undefined : 'main')),
              directory: directoryOf(data.directory ?? ''),
              source: op === 'import' ? ('import' as const) : ('connect' as const),
            }
      return await mutateLiveGit({
        spaceId: space.id,
        slug: space.slug,
        project: project.id,
        projectName: project.name,
        uid: view.user.id,
        op,
        checks: [membership, workspace, projectCheck(project)],
        interval: data.interval,
        expected: data.revision,
        desired,
      })
    }
    const pk = 'workspace-git#' + space.id
    const key = project && { pk, sk: 'project#' + project.id }
    if (op === 'list') {
      const rows = !preview ? [] : key ? [await get(key)].filter((r): r is Item => !!r) : await partition(pk, 'project#')
      const allowed = new Set<string>(project ? [project.id] : projects.map((p) => p.id))
      await checkListed()
      return {
        preview,
        available: preview,
        connections: rows
          .filter((r) => allowed.has(r.projectId) && r.sk === 'project#' + r.projectId)
          .map((r) => connection(r, r.projectId)),
      }
    }
    if (!preview) fail('unavailable')
    if (!project || !key) fail('not_found')
    const write = async (change: ReturnType<typeof put>) => {
      try {
        await transact([membership, workspace, projectCheck(project), change])
      } catch (error) {
        if (error instanceof Cancelled) {
          if (error.failed(0) || error.failed(1)) fail('forbidden')
          if (error.failed(2)) fail('not_found')
          fail('conflict')
        }
        fail('unavailable')
      }
    }
    const current = await get(key)
    if (op === 'connect' || op === 'import') {
      if (current) fail('conflict')
      const repository = repoOf(
        op === 'import' && (data.repository === undefined || data.repository === '') ? 'sample/' + project.name : data.repository,
      )
      const row = {
        ...key,
        projectId: project.id,
        repository,
        branch: branchOf(data.branch ?? 'main'),
        directory: directoryOf(data.directory ?? ''),
        source: op,
        revision: newRevision(),
        updated: Date.now(),
        lastPreview: null,
      }
      await write(put(row, { condition: 'attribute_not_exists(#pk)' }))
      return connection(row, project.id)
    }
    if (!current) fail('not_found')
    const saved = connection(current, project.id)
    if (typeof data.revision !== 'string' || !token.test(data.revision)) fail('invalid_request')
    if (data.revision !== saved.revision) fail('conflict')
    const version = {
      condition: '#revision = :revision',
      values: { ':revision': saved.revision },
    }
    if (op === 'disconnect') {
      await write(remove(key, version))
      return { disconnected: true as const }
    }
    const row = {
      ...key,
      ...saved,
      revision: newRevision(),
      updated: Date.now(),
      ...(op === 'update'
        ? {
            branch: branchOf(data.branch),
            directory: directoryOf(data.directory),
          }
        : {
            lastPreview: {
              branch: branchOf(data.branch ?? saved.branch),
              at: Date.now(),
              simulated: true,
            },
          }),
    }
    await write(put(row, version))
    return connection(row, project.id)
  } catch (error) {
    if (error instanceof Error && ['deploy_failed', 'invalid_zip', 'archive_too_large'].includes(error.message)) throw error
    if (error instanceof GitError || error instanceof LiveGitError) throw error
    fail('unavailable')
  }
}
