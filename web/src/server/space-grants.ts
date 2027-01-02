import { randomBytes, randomUUID } from 'node:crypto'
import type { SpaceView } from '../lib/spaces.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { check, get, partition, put, remove, ttl, transact, update } from './web-table.ts'

import { app, authorizeUrl, workspaceRepositories } from './github.ts'
import { consoleOrigin } from './site.ts'
import { gitActor, nativeGit } from './space-git-native.ts'
import { patCatalog, type PatRepo } from './space-pat-client.ts'
import { patKey, publicTokens, readPat, tokenAction, tokenSources } from './space-pat.ts'
import { liveLink } from './space-git-live.ts'

const keyFor = (state: string) => ({
  pk: 'space-github-oauth#' + state,
  sk: 'state',
})
const appsPk = (spaceId: string) => 'space-github-apps#' + spaceId
const appKey = (spaceId: string, installationId: number) => ({
  pk: appsPk(spaceId),
  sk: 'installation#' + installationId,
})
const enabled = () => process.env.ORBIT_DATA !== 'sample' && process.env.ORBIT_WORKSPACE_GIT === '1'
async function config() {
  const a = enabled() ? await app().catch(() => null) : null
  const uri = consoleOrigin ? consoleOrigin + '/auth/github/callback' : (a?.callback ?? '')
  const configured = uri && a && a.client_id && a.slug && (a.callbacks ?? [a.callback]).includes(uri)
  return { a, uri, configured: !!configured }
}

export async function finishWorkspaceGit(request: Request, active: { userId: string; loginId: string }) {
  const query = new URL(request.url).searchParams
  const state = query.get('state') ?? ''
  if (!enabled() || !/^[0-9a-f]{64}$/.test(state)) return new Response(null, { status: 400 })
  const key = keyFor(state)
  const row = await get(key)
  if (!row || row.loginId !== active.loginId || row.uid !== active.userId || row.expires <= Date.now())
    return new Response(null, { status: 403 })
  const back = (result: string) =>
    new Response(null, {
      status: 303,
      headers: {
        location: '/w/' + row.spaceId + '/git?github=' + result,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      },
    })
  try {
    const { a, uri, configured } = await config()
    if (!configured || !a || a.id !== row.appId) return back('error')
    const guards = [
      await spaceMembershipCheck(active.userId, row.slug, ['owner', 'admin']),
      check({ pk: 'spaces-space#' + row.slug, sk: 'space' }, '#id = :id', {
        values: { ':id': row.spaceId },
      }),
    ]
    const code = query.get('code')
    if (!code) {
      await transact([...guards, remove(key, { condition: '#loginId = :id', values: { ':id': active.loginId } })])
      return back('cancelled')
    }
    const catalog = await workspaceRepositories(a, code, uri, row.verifier)
    const existing = await partition(appsPk(row.spaceId), 'installation#')
    const current = new Set(catalog.installations.map((installation) => installation.installationId))
    const now = Date.now()
    await transact([
      ...guards,
      remove(key, { condition: '#loginId = :id', values: { ':id': active.loginId } }),
      ...existing
        .filter((installation) => !current.has(Number(installation.installationId)))
        .map((installation) =>
          remove(appKey(row.spaceId, Number(installation.installationId)), {
            condition: '#updated = :updated',
            values: { ':updated': installation.updated },
          }),
        ),
      ...catalog.installations.map((installation) =>
        put({
          ...appKey(row.spaceId, installation.installationId),
          installationId: installation.installationId,
          account: installation.account,
          login: catalog.login,
          appId: a.id,
          repos: installation.repos,
          updated: now,
        }),
      ),
    ])
    return back('connected')
  } catch {
    return back('error')
  }
}

function grantKey(spaceId: string, repository: string) {
  return { pk: 'workspace-git-grants#' + spaceId, sk: 'repo#' + repository.toLowerCase() }
}

function grantView(row: Record<string, unknown>) {
  return {
    ...(row.tokenId ? { tokenId: String(row.tokenId) } : {}),
    repository: String(row.repository),
    repositoryId: Number(row.repositoryId),
    installationId: Number(row.installationId),
    enabled: row.enabled === true,
    revision: String(row.revision),
    branch: String(row.branch ?? 'main'),
  }
}

export async function repositoryGrants(view: SpaceView, data: Record<string, unknown>, loginId: string) {
  const space = view.current
  if (!loginId || !space || !['owner', 'admin'].includes(space.role)) throw Error('forbidden')
  if (process.env.ORBIT_DATA === 'sample') throw Error('unavailable')
  const guards = [
    await spaceMembershipCheck(view.user.id, space.slug, ['owner', 'admin']),
    check({ pk: 'spaces-space#' + space.slug, sk: 'space' }, '#id = :id', {
      values: { ':id': space.id },
    }),
  ]
  const pk = 'workspace-git-grants#' + space.id
  if (data.op === 'inspect') {
    const { inspectSource, validateSource } = await import('./space-source-check.ts')
    const { branchOf, repoOf, directoryOf } = await import('./space-git.ts')
    const report = await inspectSource(space.id, view.user.id, repoOf(data.repository), branchOf(data.branch), guards)
    if (data.confirm === true) validateSource(report, data.scanId, directoryOf(data.directory))
    return report
  }
  const actor = { uid: view.user.id, owner: space.role === 'owner' }
  if (['tokenVerify', 'tokenSave', 'tokenRemove'].includes(String(data.op)))
    return tokenAction(space.id, data, guards, actor)

  if (data.op === 'sources') {
    const [tokens, apps, rows] = await Promise.all([
      tokenSources(space.id),
      partition(appsPk(space.id), 'installation#'),
      partition(pk, 'repo#'),
    ])
    await transact(guards)
    const authorized = (tokenId: string | undefined, installationId: number, repositoryId: number) =>
      rows.some(
        (grant) =>
          grant.enabled === true &&
          grant.repositoryId === repositoryId &&
          (tokenId ? grant.tokenId === tokenId : grant.installationId === installationId),
      )
    return {
      tokens: tokens.map((token) => ({
        ...token,
        repos: token.repos.map((repo) => ({
          ...repo,
          authorized: authorized(token.id, 0, repo.repositoryId),
        })),
      })),
      apps: apps.map((row) => {
        const installationId = Number(row.installationId)
        return {
          id: installationId,
          installationId,
          account: String(row.account ?? ''),
          login: String(row.login ?? ''),
          updated: Number(row.updated) || 0,
          repos: ((row.repos ?? []) as PatRepo[]).map((repo) => ({
            ...repo,
            installationId,
            authorized: authorized(undefined, installationId, repo.repositoryId),
          })),
        }
      }),
    }
  }

  if (data.op === 'connections' || data.op === 'start') {
    const { a, uri, configured } = await config()
    const ready = enabled() && configured
    if (data.op === 'connections') {
      const [grants, links, apps, capable, tokens] = await Promise.all([
        partition(pk, 'repo#'),
        partition('workspace-git-live#' + space.id, 'project#'),
        partition(appsPk(space.id), 'installation#'),
        nativeGit.capable(gitActor(view.user.id)).catch(() => false),
        publicTokens(space.id),
      ])
      await transact(guards)
      const projects = new Set(view.projects.map((p) => p.id))
      const connections = links.flatMap((row) => {
        const link = liveLink(row, {
          pk: 'workspace-git-live#' + space.id,
          sk: row.sk,
        })
        if (!link || !projects.has(link.projectId)) return []
        const { projectId, repository, branch, directory, revision, phase, grantRevision } = link
        return [
          {
            projectId,
            repository,
            branch,
            directory,
            revision,
            phase,
            grantRevision,
          },
        ]
      })
      return {
        ready,
        tokens,
        capable,
        enabled: enabled(),
        configured,
        app: a?.name,
        installUrl: a?.slug ? 'https://github.com/apps/' + encodeURIComponent(a.slug) + '/installations/new' : null,
        apps: apps.map((row) => ({
          id: Number(row.installationId),
          installationId: Number(row.installationId),
          account: String(row.account ?? ''),
          login: String(row.login ?? ''),
          updated: Number(row.updated) || 0,
          repositoryCount: Array.isArray(row.repos) ? row.repos.length : 0,
        })),
        grants: grants.map(grantView),
        connections,
      }
    }
    if (!ready || !a) throw Error('unavailable')
    const state = randomBytes(32).toString('hex'),
      verifier = randomBytes(32).toString('base64url')
    const expires = Date.now() + 600_000
    await transact([
      ...guards,
      put(
        {
          ...keyFor(state),
          loginId,
          uid: view.user.id,
          spaceId: space.id,
          slug: space.slug,
          appId: a.id,
          verifier,
          expires,
          ttl: ttl(expires),
        },
        { condition: 'attribute_not_exists(#pk)' },
      ),
    ])
    return { url: authorizeUrl(a, uri, state, verifier) }
  }

  if (data.op === 'appRemove') {
    const installationId = data.installationId
    if (typeof installationId !== 'number' || !Number.isSafeInteger(installationId) || installationId <= 0)
      throw Error('invalid_request')
    const key = appKey(space.id, installationId)
    const row = await get(key)
    if (!row) throw Error('not_found')
    const grants = (await partition(pk, 'repo#')).filter((grant) => grant.installationId === installationId)
    const revisions = new Set(grants.map((grant) => String(grant.revision)))
    const links = await partition('workspace-git-live#' + space.id, 'project#')
    if (links.some((link) => revisions.has(String(link.grantRevision)))) throw Error('conflict')
    await transact([
      ...guards,
      remove(key, { condition: '#updated = :updated', values: { ':updated': row.updated } }),
      ...grants.map((grant) => remove({ pk, sk: grant.sk })),
    ])
    return {}
  }

  if (data.op === 'authorize') {
    const repository = typeof data.repository === 'string' ? data.repository.trim() : ''
    if (!/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repository)) throw Error('invalid_request')
    const existing = (await partition(pk, 'repo#')).find(
      (grant) => String(grant.repository).toLowerCase() === repository.toLowerCase(),
    )
    let selected: PatRepo & { installationId: number; tokenId?: string }
    if (data.tokenId !== undefined) {
      if (typeof data.tokenId !== 'string' || !/^[a-f0-9]{32}$/.test(data.tokenId)) throw Error('invalid_request')
      const token = await get(patKey(space.id, data.tokenId))
      if (!token) throw Error('not_found')
      const catalog = await patCatalog(await readPat(space.id, data.tokenId, repository))
      const repo = catalog.repos.find((candidate) => candidate.repository.toLowerCase() === repository.toLowerCase())
      if (!repo) throw Error('forbidden')
      selected = { ...repo, installationId: 0, tokenId: data.tokenId }
    } else {
      const installationId = data.installationId
      if (typeof installationId !== 'number' || !Number.isSafeInteger(installationId) || installationId <= 0)
        throw Error('invalid_request')
      const connection = await get(appKey(space.id, installationId))
      if (!connection) throw Error('forbidden')
      const repo = ((connection.repos ?? []) as PatRepo[]).find(
        (candidate) => candidate.repository.toLowerCase() === repository.toLowerCase(),
      )
      if (!repo) throw Error('forbidden')
      selected = { ...repo, installationId }
    }
    if (existing) {
      if (
        existing.enabled !== true ||
        existing.repositoryId !== selected.repositoryId ||
        existing.installationId !== selected.installationId ||
        (selected.tokenId && existing.tokenId !== selected.tokenId)
      )
        throw Error('conflict')
      await transact(guards)
      return grantView(existing)
    }
    const row = {
      ...grantKey(space.id, selected.repository),
      repository: selected.repository,
      repositoryId: selected.repositoryId,
      installationId: selected.installationId,
      ...(selected.tokenId ? { tokenId: selected.tokenId } : {}),
      branch: selected.branch || 'main',
      enabled: true,
      revision: randomUUID().replaceAll('-', ''),
    }
    await transact([...guards, put(row, { condition: 'attribute_not_exists(#pk)' })])
    return grantView(row)
  }

  if (data.op === 'list') {
    const rows = await partition(pk, 'repo#')
    await transact(guards)
    return rows
      .filter((r) => r.tokenId || enabled())
      .map((r) => ({
        ...(r.tokenId ? { tokenId: r.tokenId } : {}),
        repository: r.repository,
        branch: r.branch,
        repositoryId: r.repositoryId,
        installationId: r.installationId,
        enabled: r.enabled,
        revision: r.revision,
      }))
  }

  const repository = typeof data.repository === 'string' ? data.repository.trim() : ''
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repository)) throw Error('invalid_request')
  const key = grantKey(space.id, repository)
  const row = await get(key)
  if (!enabled() && !row?.tokenId) throw Error('unavailable')
  if (data.op === 'disable' || data.op === 'enable') {
    if (!row || row.revision !== data.revision || row.enabled === (data.op === 'enable')) throw Error('conflict')
    await transact([
      ...guards,
      update(key, 'SET #enabled = :enabled', {
        condition: '#revision = :rev AND #enabled = :previous',
        values: {
          ':enabled': data.op === 'enable',
          ':rev': row.revision,
          ':previous': row.enabled,
        },
      }),
    ])
    return {}
  }
  throw Error('invalid_request')
}
