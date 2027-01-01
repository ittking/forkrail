import { createHash } from 'node:crypto'
import { branchOf } from './space-git.ts'
import { signedByGithub } from './github.ts'
import { gitConnectionKey, gitGrant, gitNumber, gitProjectId, grantCheck, liveGitVersion, liveLink, matchesGitGrant } from './space-git-live.ts'
import { gitActor, nativeGit } from './space-git-native.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { Cancelled, check, get, partition, put, transact } from './web-table.ts'

const MAX_BYTES = 1024 * 1024
const sha = /^[a-f0-9]{40}$/
const scopeSlug = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/
const managers = ['owner', 'admin'] as const
type Scope = { slug: string; projectId: string }

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

async function boundedBody(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > MAX_BYTES) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let length = 0
  let text = ''
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) return text + decoder.decode()
      length += part.value.byteLength
      if (length > MAX_BYTES) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(part.value, { stream: true })
    }
  } finally {
    reader.releaseLock()
  }
}

/** Scoped ingress. Route parameters, never delivery payload fields, select the workspace and project. */
export async function handleSpaceGitWebhook(request: Request, scope: Scope): Promise<Response> {
  if (process.env.ORBIT_WORKSPACE_GIT !== '1' || process.env.ORBIT_DATA === 'sample' || !scopeSlug.test(scope.slug) || !gitProjectId(scope.projectId))
    return json(404, { error: 'not_found' })
  if (request.method !== 'POST') return json(405, { error: 'invalid_request' })
  const signature = request.headers.get('x-hub-signature-256')
  if (!signature || !/^sha256=[a-f0-9]{64}$/.test(signature)) return json(401, { error: 'forbidden' })
  let body: string | null
  try {
    body = await boundedBody(request)
  } catch {
    return json(400, { error: 'invalid_request' })
  }
  if (body === null) return json(413, { error: 'invalid_request' })
  try {
    if (!(await signedByGithub(body, signature))) return json(401, { error: 'forbidden' })
    if (request.headers.get('x-github-event') !== 'push') return json(202, { accepted: false })
    let payload
    try {
      payload = JSON.parse(body)
    } catch {
      return json(400, { error: 'invalid_request' })
    }
    if (
      !payload ||
      !gitNumber(payload.repository?.id) ||
      !gitNumber(payload.installation?.id) ||
      typeof payload.repository.full_name !== 'string' ||
      typeof payload.ref !== 'string' ||
      !payload.ref.startsWith('refs/heads/') ||
      typeof payload.before !== 'string' ||
      !sha.test(payload.before) ||
      typeof payload.after !== 'string' ||
      !sha.test(payload.after)
    )
      return json(400, { error: 'invalid_request' })
    if (payload.deleted || /^0+$/.test(payload.after)) return json(202, { accepted: false })
    let branch
    try {
      branch = branchOf(payload.ref.slice('refs/heads/'.length))
    } catch {
      return json(400, { error: 'invalid_request' })
    }

    const workspaceKey = { pk: 'spaces-space#' + scope.slug, sk: 'space' }
    const space = await get(workspaceKey)
    if (typeof space?.id !== 'string' || space.slug !== scope.slug) return json(404, { error: 'not_found' })
    const pk = 'workspace-projects#' + space.id
    const project = (await partition(pk, 'project#')).find(
      (row) => row.pk === pk && row.id === scope.projectId && typeof row.name === 'string' && row.sk === 'project#' + row.name,
    )
    if (!project) return json(404, { error: 'not_found' })
    const key = gitConnectionKey(space.id, scope.projectId)
    const link = liveLink(await get(key), key)
    if (
      link?.phase !== 'active' ||
      link.repositoryId !== payload.repository.id ||
      link.installationId !== payload.installation.id ||
      link.repository.toLowerCase() !== payload.repository.full_name.toLowerCase()
    )
      return json(404, { error: 'not_found' })
    const grant = await gitGrant(space.id, link.repository)
    if (!grant || !matchesGitGrant(link, grant)) return json(404, { error: 'not_found' })
    const membership = await spaceMembershipCheck(link.uid, scope.slug, managers).catch(() => null)
    if (!membership) return json(403, { error: 'forbidden' })
    const actor = gitActor(link.uid)
    if (!(await nativeGit.capable(actor))) return json(503, { error: 'unavailable' })

    // A signed body may be replayed with a different, unsigned delivery header.
    const digest = createHash('sha256').update(body).digest('hex')
    const delivery = { pk: 'workspace-git-deliveries#' + space.id, sk: scope.projectId + '#' + digest }
    const { condition, ...version } = liveGitVersion(link.revision)
    try {
      await transact([
        membership,
        check(workspaceKey, '#id = :id', { values: { ':id': space.id } }),
        check({ pk, sk: project.sk }, '#id = :id', { values: { ':id': scope.projectId } }),
        grantCheck(grant),
        check(key, condition, version),
        put({ ...delivery, at: Date.now() }, { condition: 'attribute_not_exists(#pk)' }),
      ])
    } catch (error) {
      if (error instanceof Cancelled && error.failed(5) && ![0, 1, 2, 3, 4].some((i) => error.failed(i)))
        return json(202, { accepted: false, duplicate: true })
      if (error instanceof Cancelled) return json(409, { error: 'conflict' })
      throw error
    }
    const reply = await nativeGit.run(
      {
        action: 'git_push',
        project: scope.projectId,
        repo_id: link.repositoryId,
        branch,
        sha: payload.after,
        before: payload.before,
        pusher_role: 'none',
        require_branch_head: true,
        workspace_guard: {
          workspace_id: space.id,
          workspace_slug: scope.slug,
          project_name: project.name,
          revision: link.revision,
          repository_id: link.repositoryId,
          installation_id: link.installationId,
        },
      },
      actor,
    )
    // Keep the claim on transport errors: the native process may already have started the build.
    return reply.ok ? json(202, { accepted: true }) : json(503, { error: 'unavailable' })
  } catch {
    return json(503, { error: 'unavailable' })
  }
}
