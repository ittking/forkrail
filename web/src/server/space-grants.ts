import { randomBytes, randomUUID } from 'node:crypto'
import type { SpaceView } from '../lib/spaces.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { check, get, partition, put, remove, ttl, transact, update } from './web-table.ts'

import { app, authorizeUrl, workspaceRepositories } from './github.ts'
import { consoleOrigin } from './site.ts'
import { gitActor, nativeGit } from './space-git-native.ts'
import { publicTokens, tokenAction } from './space-pat.ts'
import { liveLink } from './space-git-live.ts'

const keyFor = (state: string) => ({
  pk: 'space-github-oauth#' + state,
  sk: 'state',
})
const catalogKey = (spaceId: string, loginId: string) => ({
  pk: 'space-github-catalog#' + spaceId,
  sk: 'login#' + loginId,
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
    await transact([
      ...guards,
      remove(key, {
        condition: '#loginId = :id',
        values: { ':id': active.loginId },
      }),
    ])
    const code = query.get('code')
    if (!code) return back('cancelled')
    const repos = await workspaceRepositories(a, code, uri, row.verifier)
    const expires = Date.now() + 5 * 60_000
    await transact([
      ...guards,
      put({
        ...catalogKey(row.spaceId, active.loginId),
        repos,
        appId: a.id,
        expires,
        ttl: ttl(expires),
      }),
    ])
    return back('choose')
  } catch {
    return back('error')
  }
}

// Only the session endpoint can select a repository from a verified OAuth catalog.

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
  if (['tokenVerify', 'tokenSave', 'tokenRemove', 'tokenCatalog', 'tokenAdd'].includes(String(data.op)))
    return tokenAction(space.id, data, guards, actor)
  if (data.op === 'connections' || data.op === 'start' || data.op === 'select') {
    const { a, uri, configured } = await config()
    const ready = enabled() && configured
    if (data.op === 'connections') {
      const [grants, links, catalog, capable, tokens] = await Promise.all([
        partition(pk, 'repo#'),
        partition('workspace-git-live#' + space.id, 'project#'),
        get(catalogKey(space.id, loginId)),
        nativeGit.capable(gitActor(view.user.id)).catch(() => false),
        publicTokens(space.id, actor),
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
        available: ready && catalog && catalog.expires > Date.now() && catalog.appId === a?.id ? catalog.repos : [],
        grants: grants.map(({ repository, installationId, enabled, revision, branch, tokenId }) => ({
          ...(tokenId ? { tokenId } : {}),
          repository,
          installationId,
          enabled,
          revision,
          branch,
        })),
        connections,
      }
    }
    if (!ready || !a) throw Error('unavailable')
    if (data.op === 'start') {
      const state = randomBytes(32).toString('hex'),
        verifier = randomBytes(32).toString('base64url')
      const expires = Date.now() + 600_000
      await transact([
        ...guards,
        remove(catalogKey(space.id, loginId)),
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
    const key = catalogKey(space.id, loginId)
    const catalog = await get(key)
    const repo = catalog?.repos?.find((r: { repositoryId: number }) => r.repositoryId === data.repositoryId)
    if (!catalog || !repo || catalog.appId !== a.id || catalog.expires <= Date.now()) throw Error('forbidden')
    guards.push(
      check(key, '#expires = :expires AND #appId = :app', {
        values: { ':expires': catalog.expires, ':app': a.id },
      }),
    )
    data = { ...repo, op: 'allow' }
  } else if (data.op === 'allow') throw Error('forbidden')

  if (data.op === 'list') {
    const rows = await partition(pk, 'repo#')
    await transact(guards)
    return rows
      .filter((r) => r.tokenId || enabled())
      .map(({ repository, repositoryId, installationId, enabled, revision, branch, tokenId }) => ({
        ...(tokenId ? { tokenId } : {}),
        repository,
        branch,
        repositoryId,
        installationId,
        enabled,
        revision,
      }))
  }
  const repository = typeof data.repository === 'string' ? data.repository.trim() : ''
  if (!/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repository)) throw Error('invalid_request')
  const key = { pk, sk: 'repo#' + repository.toLowerCase() }
  const row = await get(key)
  if (!enabled() && !row?.tokenId) throw Error('unavailable')
  if (data.op === 'allow') {
    const { repositoryId, installationId } = data
    if (![repositoryId, installationId].every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0))
      throw Error('invalid_request')
    if (row) throw Error('conflict')
    await transact([
      ...guards,
      put(
        {
          ...key,
          repository,
          repositoryId,
          installationId,
          branch: data.branch ?? 'main',
          enabled: true,
          revision: randomUUID().replaceAll('-', ''),
        },
        { condition: 'attribute_not_exists(#pk)' },
      ),
    ])
  } else if (data.op === 'disable' || data.op === 'enable') {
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
  } else throw Error('invalid_request')
  return {}
}
