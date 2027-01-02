import { buildsUnavailable } from './place.ts'
import { accessKeys, authenticateSpace, machineAllowed } from './space-access.ts'
import { spaceMcp } from './space-mcp.ts'
import { activity, changed } from './space-activity.ts'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { SPACE_AVATAR_MAX_DATA_URL } from '../lib/space-avatar.ts'
import type { SpaceView } from '../lib/spaces.ts'
import { emailOf, canLogin, loginEmail, createSpace, directory, changeSpace } from './space-directory.ts'
import { consumeCode, issueCode, revokeCode } from './space-otp.ts'
import { sendSpaceMail } from './space-mail.ts'
import { nativeProjectHost, createProject, domainChange, listProjects, pendingDomain, workspaceDomainRegistry } from './space-projects.ts'
import { deploySpaceProject, listSpaceDeployments } from './space-deploy.ts'
import { Cancelled, transact, get, put, remove, ttl, update, write } from './web-table.ts'
import { appsDomain, consoleOrigin, requestHost } from './site.ts'

const seconds = 14 * 86400
const JSON_LIMIT = 8192
const AVATAR_JSON_LIMIT = SPACE_AVATAR_MAX_DATA_URL + 4096
const sessionKey = (token: string) => ({ pk: 'workspace-session#' + createHash('sha256').update(token).digest('hex'), sk: 'login' })
const sample = process.env.ORBIT_DATA === 'sample'
const local = (request: Request) =>
  sample &&
  process.env.ORBIT_PREVIEW_MAIL === '1' &&
  /^127\.0\.0\.1:\d+$/.test(requestHost(request)) &&
  request.headers.get('host') === requestHost(request)
// A loopback console uses HTTP cookies but never bypasses email verification or seeds data.
const loopback = (request: Request) =>
  !sample &&
  process.env.ORBIT_LOCAL_CONSOLE === '1' &&
  consoleOrigin === 'http://127.0.0.1:3041' &&
  requestHost(request) === '127.0.0.1:3041' &&
  request.headers.get('host') === '127.0.0.1:3041'
const cookieName = (request: Request) => (loopback(request) ? 'orbit_local_space' : local(request) ? 'orbit_space' : '__Host-orbit_space')
const cookie = (request: Request, token: string) =>
  cookieName(request) +
  '=' +
  token +
  '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
  (token ? seconds : 0) +
  (local(request) || loopback(request) ? '' : '; Secure')

const loginKey = (userId: string, loginId: string) => ({ pk: 'workspace-logins#' + userId, sk: 'login#' + loginId })
function loginIndex(request: Request, userId: string, loginId: string, sessionPk: string, expires: number) {
  const ua = request.headers.get('user-agent') ?? ''
  const agent = /iPhone|iPad/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Web'
  return put(
    { ...loginKey(userId, loginId), loginId, sessionPk, created: expires - seconds * 1000, expires, agent, ttl: ttl(expires) },
    { condition: 'attribute_not_exists(#pk)' },
  )
}

export async function session(request: Request) {
  const parts =
    request.headers
      .get('cookie')
      ?.split(';')
      .map((x) => x.trim())
      .filter((x) => x.startsWith(cookieName(request) + '=')) ?? []
  if (parts.length !== 1) return null
  const token = parts[0].split('=')[1]
  if (!/^[a-f0-9]{64}$/.test(token)) return null
  const key = sessionKey(token)
  let entry = await get(key)
  if (!entry || entry.expires <= Date.now()) return null
  if (!entry.loginId) {
    const loginId = randomUUID()
    try {
      await transact([
        update(key, 'SET #loginId = :id', {
          condition: '#userId = :uid AND attribute_not_exists(#loginId)',
          values: { ':uid': entry.userId, ':id': loginId },
        }),
        loginIndex(request, entry.userId, loginId, key.pk, entry.expires),
      ])
      entry = { ...entry, loginId }
    } catch (error) {
      if (!(error instanceof Cancelled)) throw error
      entry = await get(key)
      if (!entry?.loginId || entry.expires <= Date.now()) return null
    }
  }
  return { key, loginId: String(entry.loginId), userId: String(entry.userId), last: String(entry.last ?? '') }
}

export async function logout(request: Request) {
  const active = await session(request)
  if (active) await transact([remove(active.key), remove(loginKey(active.userId, active.loginId))])
  return cookie(request, '')
}

export async function spaceView(userId: string, slug?: string): Promise<SpaceView> {
  const view = await directory(userId, slug)
  const registry = await get(workspaceDomainRegistry)
  const domains: Record<string, string> = registry?.domains ?? {}
  const spaces = view.spaces.map((s) => ({ ...s, domain: domains[s.id] ?? null }))
  const current = spaces.find((s) => s.id === view.current?.id) ?? null
  if (slug && !current) throw new Error('forbidden')
  const projects = current
    ? (await listProjects(current)).map((p) => {
        const alias = registry?.projectHosts?.[p.id]
        if (alias?.spaceId === current.id) return { ...p, host: alias.domain }
        if (!sample && !current.domain) return { ...p, host: nativeProjectHost(p.id) }
        return p
      })
    : []
  return {
    ...view,
    spaces,
    current,
    projects,
    ...(buildsUnavailable() ? { buildsUnavailable: true } : {}),
    canGrantRepositories: !sample && !!current && ['owner', 'admin'].includes(current.role),
    pendingDomain: await pendingDomain(current),
    appsDomain,
  }
}

export async function home(userId: string, last: string, next: unknown = '') {
  const { spaces } = await directory(userId)
  if (typeof next === 'string' && /^\/w\/[a-z0-9-]+(?:\/[a-z0-9_-]+)*$/.test(next) && spaces.some((s) => s.id === next.split('/')[2]))
    return next
  const selected = spaces.find((s) => s.slug === last) ?? spaces[0]
  return selected ? '/w/' + selected.id + '/dashboard' : '/workspaces'
}

const errors = new Set([
  'build_unavailable',
  'deploy_failed',
  'archive_too_large',
  'invalid_zip',
  'invalid_email',
  'invalid_code',
  'rate_limited',
  'mail_unavailable',
  'invalid_name',
  'invalid_avatar',
  'invalid_slug',
  'slug_taken',
  'already_member',
  'last_owner',
  'invalid_role',
  'conflict',
  'forbidden',
  'not_found',
  'invalid_domain',
  'reserved_domain',
  'domain_taken',
  'dns_pending',
  'project_taken',
  'invalid_request',
])
function json(data: unknown, status = 200, set?: string) {
  const headers = new Headers({ 'cache-control': 'private, no-store' })
  if (set) headers.set('set-cookie', set)
  return Response.json(data, { status, headers })
}

export async function spaceApi(request: Request): Promise<Response> {
  if (sample && !local(request)) return json({ error: 'forbidden' }, 403)
  const type = request.headers.get('content-type')?.split(';')[0]
  if (request.method !== 'POST' || (type !== 'application/json' && type !== 'application/zip'))
    return json({ error: 'invalid_request' }, 400)
  const origin = local(request) ? 'http://' + requestHost(request) : (consoleOrigin ?? 'https://' + requestHost(request))
  if (request.headers.get('origin') !== origin) return json({ error: 'forbidden' }, 403)
  if (type === 'application/zip') {
    try {
      const active = await session(request)
      if (!active) return json({ error: 'unauthorized' }, 401)
      const slug = request.headers.get('x-orbit-space')
      const id = request.headers.get('x-orbit-project')
      if (!slug || !id) return json({ error: 'not_found' }, 404)
      const view = await spaceView(active.userId, slug)
      const project = view.projects.find((p) => p.id === id)
      if (!project || !view.current || view.current.role === 'viewer') return json({ error: 'forbidden' }, 403)
      if (view.projects.some((p) => p.id === id && p.deleting)) return json({ error: 'conflict' }, 400)
      if (buildsUnavailable()) return json({ error: 'build_unavailable' }, 400)
      const size = Number(request.headers.get('content-length'))
      if (!Number.isSafeInteger(size) || size <= 0 || size > 16 * 1024 * 1024) return json({ error: 'invalid_zip' }, 413)
      const archive = await readBody(request, 16 * 1024 * 1024)
      if (archive.length !== size) return json({ error: 'invalid_zip' }, 400)
      const check = await spaceView(active.userId, slug)
      if (!check.projects.some((p) => p.id === id) || check.current?.role === 'viewer') return json({ error: 'forbidden' }, 403)
      if (!(await session(request))) return json({ error: 'unauthorized' }, 401)
      return json(await changed(check, 'upload', { id }, await deploySpaceProject(project, view.user, archive)))
    } catch {
      return json({ error: 'deploy_failed' }, 400)
    }
  }
  if (Number(request.headers.get('content-length')) > AVATAR_JSON_LIMIT) return json({ error: 'invalid_request' }, 413)
  const data = await readBody(request, AVATAR_JSON_LIMIT)
    .then((raw) => JSON.parse(raw.toString('utf8')))
    .catch(() => null)
  if (!data || typeof data.action !== 'string') return json({ error: 'invalid_request' }, 400)
  const { action } = data
  const limit = action === 'create' || action === 'avatar' ? AVATAR_JSON_LIMIT : JSON_LIMIT
  if (JSON.stringify(data).length > limit) return json({ error: 'invalid_request' }, 400)
  const locale = data.locale === 'zh-CN' ? 'zh-CN' : 'en'
  try {
    if (action === 'send' || action === 'verify') {
      const email = emailOf(data.email)
      if (!email) throw new Error('invalid_email')
      if (action === 'send') {
        const ip = local(request) || loopback(request) ? '127.0.0.1' : (request.headers.get('x-real-ip') ?? '-')
        const code = await issueCode(email, ip)
        if (!(await canLogin(email))) {
          await revokeCode(email, code)
          return json({ retryAfter: 60 })
        }
        if (local(request)) return json({ previewCode: code, retryAfter: 60 })
        try {
          await sendSpaceMail(email, 'login', code, locale)
        } catch {
          await revokeCode(email, code)
          throw new Error('mail_unavailable')
        }
        return json({ retryAfter: 60 })
      }
      await consumeCode(email, typeof data.code === 'string' ? data.code : '')
      if (!(await canLogin(email))) throw new Error('forbidden')
      const user = await loginEmail(email)
      if (local(request) && user.admin && !(await directory(user.id)).spaces.length) {
        for (const [name, slug] of [
          ['个人空间', 'personal'],
          ['OOPC', 'oopc'],
        ]) {
          await createSpace(user.id, name, slug).catch((e) => {
            if (e.message !== 'slug_taken') throw e
          })
          const s = (await directory(user.id, slug)).current!
          for (const project of slug === 'oopc' ? ['api', 'website', 'gateway'] : ['api', 'blog']) {
            await createProject(user.id, s, project).catch((e) => {
              if (e.message !== 'project_taken') throw e
            })
          }
        }
      }
      const previous = await session(request)
      const token = randomBytes(32).toString('hex')
      const expires = Date.now() + seconds * 1000
      const last = previous?.userId === user.id ? previous.last : String((await get({ pk: 'workspace-recents', sk: user.id }))?.last ?? '')
      const next = await home(user.id, last, data.next)
      const loginId = randomUUID()
      await transact([
        ...(previous ? [remove(previous.key), remove(loginKey(previous.userId, previous.loginId))] : []),
        put(
          { ...sessionKey(token), loginId, userId: user.id, last, expires, ttl: ttl(expires) },
          { condition: 'attribute_not_exists(#pk)' },
        ),
        loginIndex(request, user.id, loginId, sessionKey(token).pk, expires),
      ])
      return json({ next }, 200, cookie(request, token))
    }
    const active = await session(request)
    if (!active) return json({ error: 'unauthorized' }, 401)
    const uid = active.userId
    let slug = typeof data.slug === 'string' ? data.slug : ''
    if (action === 'create') return json(await createSpace(uid, String(data.name ?? ''), slug || undefined, data.avatar))
    if (action === 'view' && data.spaceId) {
      const space = (await directory(uid)).spaces.find((s) => s.id === data.spaceId)
      if (!space || (slug && slug !== space.slug)) throw Error('forbidden')
      slug = space.slug
    }
    if (!slug && action !== 'view') throw new Error('forbidden')
    if (!slug && action === 'view' && data.restore === true) {
      const directoryView = await spaceView(uid)
      const last = directoryView.spaces.find((s) => s.slug === active.last) ?? directoryView.spaces[0]
      return json(last ? await spaceView(uid, last.slug) : directoryView)
    }
    const view = await spaceView(uid, slug || undefined)
    const s = view.current
    if (action === 'view') {
      if (data.spaceId && s?.id !== data.spaceId) throw Error('forbidden')
      if (slug && s && active.last !== slug) {
        await write(update(active.key, 'SET #last = :slug', { condition: '#userId = :uid', values: { ':slug': slug, ':uid': uid } }))
        await write(put({ pk: 'workspace-recents', sk: uid, last: slug }))
      }
      return json(view)
    }
    if (!slug || !s || s.slug !== slug) throw new Error('forbidden')
    if (action === 'account') return json(await (await import('./space-account.ts')).handleAccount(view, data, active.loginId))
    if (action === 'notices') return json(await (await import('./space-notices.ts')).handleNotices(view, data))
    if (action === 'grants') return json(await (await import('./space-grants.ts')).repositoryGrants(view, data, active.loginId))
    if (
      !sample &&
      ((action === 'git' && ['connect', 'import', 'update'].includes(String(data.op))) ||
        (action === 'project' && data.source === 'github'))
    ) {
      const { repositoryGrants } = await import('./space-grants.ts')
      const { pollMinutes } = await import('./space-pat-deploy.ts')
      pollMinutes(data.interval)
      if (action === 'git' && data.op === 'update') {
        const { gitConnectionKey, gitProjectId, liveLink } = await import('./space-git-live.ts')
        if (!gitProjectId(data.id)) throw Error('invalid_request')
        const key = gitConnectionKey(s.id, data.id)
        const previous = liveLink(await get(key), key)
        if (!previous || previous.revision !== data.revision) throw Error('conflict')
        data.repository = previous.repository
      }
      await repositoryGrants(view, { ...data, op: 'inspect', confirm: true }, active.loginId)
      if (action === 'project') {
        const wantsDatabase = databaseRequested(data)
        if (wantsDatabase && !['owner', 'admin'].includes(s.role)) throw Error('forbidden')
        const applySettings = (await import('./space-import.ts')).importSettings(data)
        const created = await createProject(uid, s, data.name, true)
        const next = { ...view, projects: [...view.projects, created] }
        await changed(next, 'project', {}, created)
        let linked = true
        try {
          await applySettings(next, created)
          const { handleGit } = await import('./space-git.ts')
          const link = { ...data, op: 'import', id: created.id }
          await changed(next, 'git', link, await handleGit(next, link))
        } catch {
          // Native creation already succeeded. Offer a retry on the existing app.
          linked = false
        }
        if (!wantsDatabase) return json({ ...created, linked })
        try {
          const databases = await (await import('./space-storage.ts')).provisionProjectDatabases(next, created.id)
          return json({ ...created, linked, databases })
        } catch (e) {
          return json({ ...created, linked, databaseError: failureCode(e) })
        }
      }
    }
    if (action === 'access') return json(await accessKeys(view, data))
    if (!['invite', 'role', 'remove', 'leave', 'rename', 'avatar'].includes(action)) return await execute(view, data)
    await changeSpace(uid, slug, action, data)
    if (action === 'invite' && !sample) {
      await sendSpaceMail(String(data.email).trim().toLowerCase(), 'invite', s.name, locale)
    }
    return json(await changed(view, action, data, {}))
  } catch (e) {
    return failure(e)
  }
}
function failure(e: unknown) {
  const error = failureCode(e)
  return json(
    { error },
    error === 'forbidden' ? 403 : error === 'not_found' ? 404 : error === 'rate_limited' ? 429 : error === 'unavailable' ? 503 : 400,
  )
}
function failureCode(e: unknown) {
  return e instanceof Error && errors.has(e.message) ? e.message : 'unavailable'
}
function databaseRequested(data: Record<string, unknown>) {
  if (data.database === undefined) return false
  if (typeof data.database !== 'boolean') throw Error('invalid_request')
  return data.database
}

async function execute(view: SpaceView, data: Record<string, unknown>) {
  const s = view.current!,
    uid = view.user.id,
    action = String(data.action)
  if (action !== 'deleteProject' && view.projects.some((p) => p.id === data.id && p.deleting)) throw Error('conflict')
  if (action === 'projects') return json({ projects: view.projects })
  if (action === 'view') return json({ current: s, projects: view.projects, appsDomain: view.appsDomain })
  if (action === 'activity') return json(await activity(view))
  const done = async (value: unknown) => json(await changed(view, action, data, value))
  // IDs select resources only inside the authenticated workspace. A slug in
  // another tab, a display name or a claimed role never confers authority.
  if (
    data.id !== undefined &&
    ['git', 'analytics', 'insights', 'storage', 'releases', 'config', 'hosts', 'automation', 'network'].includes(action) &&
    !view.projects.some((p) => p.id === data.id)
  )
    throw new Error('not_found')
  if (action === 'git') return done(await (await import('./space-git.ts')).handleGit(view, data))
  if (action === 'analytics') return json(await (await import('./space-analytics.ts')).handleAnalytics(view, data))
  if (action === 'insights') return json(await (await import('./space-insights.ts')).handleInsights(view, data))
  if (action === 'storage') return done(await (await import('./space-storage.ts')).handleStorage(view, data))
  if (action === 'releases') {
    const result = await (await import('./space-releases.ts')).handleReleases(view, data)
    if (!sample && (data.op === 'promote' || data.op === 'rollback')) {
      // Deployment already succeeded. A DNS error must not cause a second promotion.
      try {
        await (await import('./space-hosts.ts')).bindDefaultProjectHost(view, String(data.id))
      } catch {
        return done({ ...result, domainPending: true })
      }
    }
    return done(result)
  }
  if (action === 'config') return done(await (await import('./space-config.ts')).handleConfig(view, data))
  if (action === 'hosts') return done(await (await import('./space-hosts.ts')).handleHosts(view, data))
  if (action === 'automation') return done(await (await import('./space-automation.ts')).handleAutomation(view, data))
  if (action === 'network') return done(await (await import('./space-network.ts')).handleNetwork(view, data))
  if (action === 'project') {
    const wantsDatabase = databaseRequested(data)
    if (wantsDatabase && !['owner', 'admin'].includes(s.role)) throw Error('forbidden')
    const project = await createProject(uid, s, data.name, !sample)
    const created = !sample && !s.domain ? { ...project, host: nativeProjectHost(project.id) } : project
    if (!wantsDatabase) return done(created)
    try {
      const databases = await (await import('./space-storage.ts')).provisionProjectDatabases(
        { ...view, projects: [...view.projects, project] },
        project.id,
      )
      return done({ ...created, databases })
    } catch (e) {
      return done({ ...created, databaseError: failureCode(e) })
    }
  }
  if (action === 'deployments' || action === 'deleteProject') {
    const project = view.projects.find((p) => p.id === data.id)
    if (!project) throw new Error('not_found')
    if (action === 'deployments') return json(await listSpaceDeployments(project))
    if (!['owner', 'admin'].includes(s.role)) throw Error('forbidden')
    if (data.confirm !== project.name) throw Error('invalid_request')
    await (await import('./space-native.ts')).removeApplication(view, project.id)
    return done({})
  }
  if (action === 'domain' || action === 'verifyDomain') return done(await domainChange(uid, s, data.domain, action === 'verifyDomain'))

  throw new Error('not_found')
}

async function readBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw Error('invalid_request')
  const reader = request.body?.getReader()
  if (!reader) throw Error('invalid_request')
  const parts: Uint8Array[] = []
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw Error('invalid_request')
    }
    parts.push(value)
  }
  return Buffer.concat(parts)
}

export async function spaceMachine(request: Request, slug: string, mcp = false) {
  if (sample && !local(request)) return json({ error: 'forbidden' }, 403)
  const origin = request.headers.get('origin')
  if (origin && origin !== (local(request) ? 'http://' + requestHost(request) : (consoleOrigin ?? 'https://' + requestHost(request))))
    return json({ error: 'forbidden' }, 403)
  if (request.method !== 'POST') return json({ error: 'invalid_request' }, 405)
  const auth = () => authenticateSpace(request, slug, spaceView)
  try {
    const principal = await auth()
    if (!principal) return json({ error: 'unauthorized' }, 401)
    const { view, write: canWrite } = principal
    const type = request.headers.get('content-type')?.split(';')[0]
    if (!mcp && type === 'application/zip') {
      const id = request.headers.get('x-orbit-project')
      if (!canWrite || !view.projects.some((p) => p.id === id)) return json({ error: 'forbidden' }, 403)
      if (view.projects.some((p) => p.id === id && p.deleting)) return json({ error: 'conflict' }, 400)
      if (buildsUnavailable()) return json({ error: 'build_unavailable' }, 400)
      const archive = await readBody(request, 16 * 1024 * 1024)
      const updated = await auth()
      const project = updated?.view.projects.find((p) => p.id === id)
      if (!updated?.write || !project) return json({ error: 'forbidden' }, 403)
      return json(await changed(updated.view, 'upload', { id }, await deploySpaceProject(project, updated.view.user, archive)))
    }
    if (type !== 'application/json') return json({ error: 'invalid_request' }, 415)
    const data = JSON.parse((await readBody(request, 8192)).toString('utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('invalid_request')
    async function invoke(body: Record<string, unknown>) {
      if (!machineAllowed(body, !mcp && canWrite) || (body.slug !== undefined && body.slug !== slug))
        return json({ error: 'forbidden' }, 403)
      try {
        return await execute(view, { ...body, slug })
      } catch (e) {
        return failure(e)
      }
    }
    return mcp ? await spaceMcp(data, view, invoke) : await invoke(data)
  } catch (e) {
    return e instanceof SyntaxError ? json({ error: 'invalid_request' }, 400) : failure(e)
  }
}
