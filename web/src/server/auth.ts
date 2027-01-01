import { instancePage } from '../lib/instance-pages.ts'
/*
 * Who is asking. Every request passes `gate` (from `src/start.ts`) before any
 * page or server function runs, and every server function asks `need` for the
 * person and their role.
 *
 * People sign in with GitHub, through the install's own GitHub App
 * (`github.ts`): `/auth/github` sends them there, GitHub sends them back to
 * `/auth/github/callback`, and whoever they turn out to be is let in if they are
 * one of the install's owners or a member of its team (`accounts.ts`). A session
 * is a random token in an HttpOnly cookie; the dashboard's table keeps its hash. Each worker
 * remembers a session for 30 seconds, so a page isn't one database query per
 * request, and so someone removed is out everywhere within that time.
 *
 * GitHub sends people back only to addresses the app lists, and a preview
 * deployment's address isn't one. So a preview names itself in the `state` it
 * sends, the listed address (production) passes GitHub's answer on to it
 * untouched, and the preview finishes the sign-in against its own cookie.
 *
 * On a server of one's own (`place.ts`) nobody needs a GitHub App to begin with: root there makes
 * a link that signs whoever opens it in, once (`orbit sign-in`). The link's secret is after
 * its `#`, which browsers keep to themselves, and the sign-in page posts it to `/auth/link`.
 *
 * A terminal signs in another way (`orbit login`, `tokens.ts`) and then
 * talks to `/api/v1` only, with its token in an Authorization header and never
 * a cookie: `bearer` says whose it is. A chat app a person connected (`mcp/oauth.ts`) has a token
 * of its own too, for the MCP server at `/mcp` and nothing else.
 *
 * Without local VPS credentials, development can run with no sign-in gate.
 * Set ORBIT_AUTH=github to exercise the gate locally.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'

import { getRequest } from '@tanstack/react-start/server'

import * as accounts from './accounts.ts'
import type { Account, Actor, Role } from './accounts.ts'
import * as github from './github.ts'
import * as site from './site.ts'
import { bearerFor } from './mcp/internal.ts'
import { MCP_OPEN } from './mcp/paths.ts'
import * as tokens from './tokens.ts'
import { OWN_PROJECT } from './own.ts'
import { isSample as sample } from './place.ts'
import { localServicesConfigured } from './aws.ts'
import { orLast } from './ride-out.ts'

export type { Role } from './accounts.ts'

export type Viewer = {
  /** Null on a developer's laptop: nobody's account. */
  userId: number | null
  githubId: number | null
  login: string
  name: string
  avatar: string | null
  role: Role
  /** `link`: from a link made on the server, without a GitHub account. */
  via: 'github' | 'link' | 'local'
}

export const CALLBACK_PATH = '/auth/github/callback'
/** In the sign-in's cookie, before where to go: it's to give someone signed in a GitHub account. */
const LINKING = 'link:'
/** The browser keeps the cookie this long; the session itself ends 30 days after its last use. */
const COOKIE_DAYS = 180
/** How long a sign-in may take between leaving for GitHub and coming back. */
const OAUTH_SECONDS = 600
const REMEMBER_MS = 30_000
const RANK: Record<Role, number> = { viewer: 0, developer: 1, member: 2, owner: 3 }
/** What a role that isn't enough is told. */
const TOO_LITTLE: Record<Role, string> = {
  viewer: 'Your role is viewer: it can look, not change. An owner can make you a member.',
  developer: "Your role is developer: it deploys previews and changes their env vars. Production and a project's settings are a member's to change.",
  member: 'Only an owner of the team can do that.',
  owner: 'Only an owner of the team can do that.',
}

/** Live VPS installations require sign-in. The sample dashboard stays public. */
export const enforced = !sample && (process.env.ORBIT_SERVER === '1' || localServicesConfigured() || process.env.ORBIT_AUTH === 'github')

/* ── cookies and small answers ───────────────────────────────── */

/** A request's cookies. One sent twice (set from two places) counts as not sent: which is ours can't be told. */
function cookiesOf(request: Request): Record<string, string> {
  const out: Record<string, string> = {}
  const twice = new Set<string>()
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=')
    if (at <= 0) continue
    const name = part.slice(0, at).trim()
    if (name in out) twice.add(name)
    out[name] = part.slice(at + 1).trim()
  }
  for (const name of twice) delete out[name]
  return out
}

const hostOf = site.requestHost

/** Cookies are Secure wherever the page is: always on orbit, not on http://localhost. */
function secure(request: Request) {
  return (request.headers.get('x-forwarded-proto') ?? new URL(request.url).protocol.replace(':', '')) === 'https'
}

/*
 * Every deployed app is on this site, and a cookie one of them sets for the whole
 * domain would come here too, in place of ours. A `__Host-` cookie is taken only
 * from this host itself (Secure, Path=/, no Domain), so none of them can set one.
 * Plain http (a laptop) can't have the prefix.
 */
function sessionCookie(request: Request) {
  return secure(request) ? '__Host-orbit_sid' : 'orbit_sid'
}

function oauthCookie(request: Request) {
  return secure(request) ? '__Host-orbit_oauth' : 'orbit_oauth'
}

/** This dashboard's own address as the asker reached it, `https://dashboard.example.com`: for the links and addresses it hands out. */
export function originOf(request: Request): string {
  return site.consoleOrigin ?? `${secure(request) ? 'https' : 'http'}://${hostOf(request)}`
}

function cookie(request: Request, name: string, value: string, maxAge: number) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure(request) ? '; Secure' : ''}`
}

/** The cookies from before the prefix, gone once someone signs in again. */
const UNPREFIXED_GONE = ['orbit_sid=; Path=/; Max-Age=0', 'orbit_oauth=; Path=/auth; Max-Age=0']

function redirect(location: string, cookies: string[] = [], status = 303) {
  const headers = new Headers({ location, 'cache-control': 'no-store' })
  for (const c of cookies) headers.append('set-cookie', c)
  return new Response(null, { status, headers })
}

/** A cookie's percent-encoded part, or nothing if it isn't one (cookies are the browser's to send). */
function decoded(part: string) {
  try {
    return decodeURIComponent(part)
  } catch {
    return ''
  }
}

/**
 * A same-site path to go back to after signing in, or `/`. Browsers drop tabs and
 * line breaks from a Location and read `\` as `/`, so either could turn a path
 * into another host: a path with them is refused, and what's left must resolve
 * on this origin.
 */
function safeNext(next: string | null | undefined) {
  if (!next || !next.startsWith('/') || /[\x00-\x1f\x7f\\]/.test(next) || next.startsWith('//') || next.startsWith('/sign-in')) return '/'
  try {
    const url = new URL(next, 'https://here.invalid')
    return url.origin === 'https://here.invalid' ? next : '/'
  } catch {
    return '/'
  }
}

function same(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/* ── who a request is from ───────────────────────────────────── */

const remembered = new Map<string, { at: number; account: Account | null }>()
const identified = new WeakMap<Request, { viewer: Viewer; token: string | null } | null>()

async function accountOf(token: string): Promise<Account | null> {
  const hit = remembered.get(token)
  if (hit && Date.now() - hit.at < REMEMBER_MS) return hit.account
  // A read that fails for a moment doesn't sign out someone seen signed in minutes ago (ride-out.ts).
  // What it stood in for isn't remembered as new: the next request reads again.
  let read = false
  const account = await orLast(
    async () => {
      const found = await accounts.sessionAccount(token)
      read = true
      return found
    },
    hit?.account ? { at: hit.at, value: hit.account } : undefined,
    'sessions',
  )
  if (!read) return account
  if (remembered.size > 5_000) remembered.clear()
  remembered.set(token, { at: Date.now(), account })
  return account
}

/** Forget what's remembered of a person's sessions and terminals, after their role or membership changed. */
export function forget(userId: number) {
  for (const [token, hit] of remembered) if (hit.account?.userId === userId) remembered.delete(token)
  for (const [token, hit] of rememberedTokens) if (hit.account?.userId === userId) rememberedTokens.delete(token)
}

/* ── a terminal's token ──────────────────────────────────────── */

export type TerminalAccount = NonNullable<Awaited<ReturnType<typeof tokens.tokenAccount>>>
const rememberedTokens = new Map<string, { at: number; account: TerminalAccount | null }>()

/**
 * Who a request to the API is from: the person its `Authorization: Bearer`
 * token belongs to, with their role as it is now, or null. Remembered for 30
 * seconds like a session. Cookies are never read here, so no page a browser
 * visits can make a request that counts as its user's.
 */
export async function bearer(request: Request): Promise<{ viewer: Viewer; account: TerminalAccount; token: string } | null> {
  // A chat app's call, made for it by the dashboard's own MCP server; its token from anywhere else is nobody's.
  const app = bearerFor(request)
  if (app !== undefined) return app && { viewer: viewerOf(app.account), account: app.account, token: app.token }
  const given = request.headers.get('authorization') ?? ''
  const token = /^Bearer (frk_[\w-]{40,100})$/.exec(given)?.[1]
  if (!token) return null
  let hit = rememberedTokens.get(token)
  if (!hit || Date.now() - hit.at >= REMEMBER_MS) {
    hit = { at: Date.now(), account: await tokens.tokenAccount(token) }
    if (rememberedTokens.size > 5_000) rememberedTokens.clear()
    rememberedTokens.set(token, hit)
  }
  return hit.account ? { viewer: viewerOf(hit.account), account: hit.account, token } : null
}

/** A token that was just made or ended: what's remembered of it is out of date. */
export function forgetToken(token: string) {
  rememberedTokens.delete(token)
}

/** Whether `role` may do what needs `min`. A role this build doesn't know may do nothing. */
export function allows(role: Role, min: Role) {
  return (RANK[role] ?? -1) >= RANK[min]
}

/** What someone whose `role` isn't `min` is told. */
export function tooLittle(role: Role, min: Role) {
  return min === 'owner' ? TOO_LITTLE.owner : (TOO_LITTLE[role] ?? TOO_LITTLE.viewer)
}

function viewerOf(account: Account): Viewer {
  return { userId: account.userId, githubId: account.githubId, login: account.login, name: account.name ?? account.login, avatar: account.avatar, role: account.role, via: account.githubId === null ? 'link' : 'github' }
}

/** The person behind a request's cookies, or null. Asked once per request. */
async function identify(request: Request): Promise<{ viewer: Viewer; token: string | null } | null> {
  if (identified.has(request)) return identified.get(request)!
  const token = cookiesOf(request)[sessionCookie(request)]
  let found: { viewer: Viewer; token: string | null } | null = null
  if (token && /^[\w-]{20,100}$/.test(token)) {
    const account = await accountOf(token)
    if (account) found = { viewer: viewerOf(account), token }
  }
  identified.set(request, found)
  return found
}

let developer: Promise<Viewer> | null = null
/** With no gate (a laptop, or sample data): the developer, as an owner. */
function localViewer(): Promise<Viewer> {
  developer ??= (async () => {
    const wanted = process.env.ORBIT_DEV_LOGIN
    const owners = sample ? [] : await github.installOwners().catch(() => [])
    const owner = owners.find((o) => o.login.toLowerCase() === wanted?.toLowerCase()) ?? (wanted ? undefined : owners[0])
    const login = owner?.login ?? wanted ?? 'local'
    return { userId: null, githubId: owner?.id ?? null, login, name: owner?.name ?? login, avatar: owner ? `https://avatars.githubusercontent.com/u/${owner.id}?v=4` : null, role: 'owner', via: 'local' } satisfies Viewer
  })()
  return developer
}

/** Who `request` is from, or null if nobody's signed in: for routes the gate lets through unsigned (`/protection`). */
export async function signedIn(request: Request): Promise<Viewer | null> {
  if (!enforced) return localViewer()
  return (await identify(request))?.viewer ?? null
}

/** Who is asking, inside a server function or route. */
export async function current(): Promise<Viewer> {
  if (!enforced) return localViewer()
  const found = await identify(getRequest())
  if (!found) throw new Error('Sign in again')
  return found.viewer
}

/** The person asking, if their role is at least `min`; otherwise an error they can read. */
export async function need(min: Role = 'viewer'): Promise<Viewer> {
  const viewer = await current()
  if (!allows(viewer.role, min)) throw new Error(tooLittle(viewer.role, min))
  await viewOnly(min)
  return viewer
}

/**
 * With demo values or blur on and changes not allowed (lib/view-mode.ts), a change is
 * refused whoever asks: anything that needs more than a viewer, sent as a POST.
 */
async function viewOnly(min: Role) {
  if (min === 'viewer') return
  const demo = await import('./demo.ts')
  if (demo.refusesChange()) throw new Error(demo.VIEW_ONLY_MESSAGE)
}

/**
 * `need`, with the asker's role read from storage now rather than remembered:
 * for changes to who's in the team and what they may do, so an owner removed
 * or demoted a moment ago (whose role another instance still remembers) can't
 * use those seconds to change the team back.
 */
export async function needNow(min: Role = 'viewer', request = enforced ? getRequest() : null): Promise<Viewer> {
  if (!request) return need(min)
  const found = await identify(request)
  if (!found?.token) throw new Error('Sign in again')
  const account = await accounts.sessionAccount(found.token)
  remembered.set(found.token, { at: Date.now(), account })
  if (!account) throw new Error('Sign in again')
  const viewer = viewerOf(account)
  if (!allows(viewer.role, min)) throw new Error(tooLittle(viewer.role, min))
  await viewOnly(min)
  return viewer
}

/** The asker as the audit table records them, and their session's token. */
export async function actor(): Promise<{ viewer: Viewer; by: Actor; token: string | null }> {
  const viewer = await current()
  const request = enforced ? getRequest() : null
  const token = request ? ((await identify(request))?.token ?? null) : null
  return { viewer, by: { userId: viewer.userId, login: viewer.login, ip: request?.headers.get('x-real-ip') ?? null }, token }
}

/* ── signing in with a link made on the server ───────────────── */

export const LINK_PATH = '/auth/link'
const PASSWORD_PATH = '/auth/password'

/** What the browser that's asking is, for the person's list of sessions. */
const fromOf = (request: Request): accounts.From => ({ ip: request.headers.get('x-real-ip'), agent: request.headers.get('user-agent') })

/** Someone is in: their session's cookie, on the way to where they were going. */
function letIn(request: Request, signedIn: accounts.SignedIn, next: string, gone: string[] = []): Response {
  remembered.set(signedIn.token, { at: Date.now(), account: signedIn.account })
  return redirect(next, [cookie(request, sessionCookie(request), signedIn.token, COOKIE_DAYS * 86_400), ...gone, ...(secure(request) ? UNPREFIXED_GONE : [])])
}

/** The sign-in page's form with a link's secret. A wrong one is only a miss: it's 256 bits. */
async function finishLink(request: Request): Promise<Response> {
  const form = await request.formData().catch(() => null)
  const secret = form?.get('secret')
  if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/.test(secret)) return redirect('/sign-in?error=link')
  try {
    const signedIn = await accounts.signInByLink(secret, fromOf(request))
    if (!signedIn) return redirect('/sign-in?error=link')
    // With no other way in yet, they're asked for a password first (Account).
    const { userId, githubId } = signedIn.account
    const again = githubId !== null || (await accounts.passwordOf(userId)).set
    return letIn(request, signedIn, again ? '/' : '/account')
  } catch (e) {
    console.error(`sign-in: the database: ${(e as Error).message}`)
    return redirect('/sign-in?error=database')
  }
}

/** The sign-in page's form with a name and a password. */
async function finishPassword(request: Request): Promise<Response> {
  const form = await request.formData().catch(() => null)
  const [name, password, next] = ['name', 'password', 'next'].map((f) => form?.get(f)).map((v) => (typeof v === 'string' ? v : ''))
  const to = safeNext(next)
  const fail = (error: string) => redirect(`/sign-in?error=${error}${to === '/' ? '' : `&next=${encodeURIComponent(to)}`}`)
  if (!accounts.validName(name.trim()) || !password) return fail('password')
  try {
    const signedIn = await accounts.signInByPassword(name.trim(), password, fromOf(request))
    return typeof signedIn === 'string' ? fail(signedIn === 'tries' ? 'tries' : 'password') : letIn(request, signedIn, to)
  } catch (e) {
    console.error(`sign-in: the database: ${(e as Error).message}`)
    return fail('database')
  }
}

/* ── signing in with GitHub ──────────────────────────────────── */


/**
 * Whether this project answers at `host`: one of its deployments (`<project>-<id>.<base domain>`),
 * or, on a server of one's own, a name it got after GitHub was connected at the server's address.
 */
async function ownHost(host: string): Promise<boolean> {
  const { routesNow } = await import('./state.ts')
  // And the routers serve it as one: a sign-in's answer goes only to a deployment of this project,
  // never to whatever else could hold a host of that shape.
  const routes = await routesNow()
  if (routes.domains?.[host]?.project === OWN_PROJECT) return true
  const id = routes.hosts[host]
  return !!id && routes.deployments[id]?.project === OWN_PROJECT
}

/** The address GitHub is told to come back to: this host's own if the app lists it, else the app's first. */
function redirectUri(app: github.App, host: string) {
  const mine = app.callbacks.find((c) => new URL(c).host === host)
  return { uri: mine ?? app.callback, listed: !!mine }
}

function startGithub(request: Request, app: github.App): Response {
  const url = new URL(request.url)
  const next = safeNext(url.searchParams.get('next'))
  const nonce = randomBytes(16).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const host = hostOf(request)
  const { uri, listed } = redirectUri(app, host)
  if (site.consoleHost && !listed) {
    return new Response('Configure the GitHub App callback on the console host.\n', { status: 503 })
  }
  // A host GitHub won't come back to (a preview) names itself, for the listed one to pass the answer on.
  const state = listed ? nonce : `${nonce}.${host}`
  // Someone signed in already, giving their person here a GitHub account.
  const link = url.searchParams.has('link') ? LINKING : ''
  const saved = cookie(request, oauthCookie(request), `${nonce}.${verifier}.${link}${encodeURIComponent(next)}`, OAUTH_SECONDS)
  return redirect(github.authorizeUrl(app, uri, state, verifier), [saved], 302)
}

async function finishGithub(request: Request, app: github.App): Promise<Response> {
  const url = new URL(request.url)
  const host = hostOf(request)
  const state = url.searchParams.get('state') ?? ''
  const dot = state.indexOf('.')
  const nonce = dot < 0 ? state : state.slice(0, dot)
  const forHost = dot < 0 ? '' : state.slice(dot + 1)
  if (forHost && forHost !== host) {
    // Another of this project's addresses began this sign-in: it holds the cookie that finishes it.
    if (site.consoleHost || !(await ownHost(forHost))) return redirect('/sign-in?error=expired')
    return redirect(`https://${forHost}${CALLBACK_PATH}${url.search}`, [], 302)
  }
  const clear = cookie(request, oauthCookie(request), '', 0)
  // The nonce and verifier are base64url, without dots; where they were going may have some (a host in `/protection?host=…`).
  const [savedNonce, verifier, ...rest] = (cookiesOf(request)[oauthCookie(request)] ?? '').split('.')
  const linking = rest[0]?.startsWith(LINKING) ?? false
  const savedNext = rest.join('.').slice(linking ? LINKING.length : 0)
  // Where they were going, kept through a failure so the next try still lands there.
  const next = safeNext(decoded(savedNext ?? ''))
  const fail = (error: string, extra = '') => redirect(`/sign-in?error=${error}${extra}${next === '/' ? '' : `&next=${encodeURIComponent(next)}`}`, [clear])
  if (url.searchParams.get('error')) return fail('denied')
  const code = url.searchParams.get('code')
  if (!code || !nonce || !savedNonce || !verifier || !same(savedNonce, nonce)) return fail('expired')

  let profile
  try {
    profile = await github.whoSignedIn(app, code, redirectUri(app, host).uri, verifier)
  } catch (e) {
    console.error(`sign-in: ${(e as Error).message}`)
    return fail('github')
  }
  if (linking) return linked(request, profile, next, [clear])
  let result
  try {
    const owner = (await github.installOwners()).some((o) => o.id === profile.id)
    result = await accounts.signIn(profile, owner, fromOf(request))
  } catch (e) {
    console.error(`sign-in: the database: ${(e as Error).message}`)
    return fail('database')
  }
  if (!result) return fail('not-member', `&login=${encodeURIComponent(profile.login)}`)
  return letIn(request, result, next, [clear])
}

/** The GitHub account `profile` is the signed-in person's, too. */
async function linked(request: Request, profile: accounts.Profile, next: string, cookies: string[]): Promise<Response> {
  const viewer = (await identify(request))?.viewer
  if (!viewer || viewer.userId === null) return redirect('/sign-in?error=expired', cookies)
  const by = { userId: viewer.userId, login: viewer.login, ip: fromOf(request).ip }
  const done = await accounts.linkGithub(viewer.userId, profile, by).catch((e) => {
    console.error(`linking a GitHub account: ${(e as Error).message}`)
    return false
  })
  forget(viewer.userId)
  return redirect(done ? next : '/account?error=github-taken', cookies)
}

/* ── connecting GitHub, on a server of one's own ─────────────── */

/*
 * The install's GitHub App is made by whoever owns the server, from its dashboard (`orbit git
 * setup` does it for an install on AWS). A form posts here, and the answer is a page that sends the
 * browser on to GitHub with the app described; the click on Create there comes back with a code.
 * The control function trades it for the app and its keys, the private one among them, which this
 * server can't read (crates/cli/src/github.rs, `AppOp`).
 */
const APP_PATH = '/auth/github/app'
const CREATED_PATH = '/auth/github/created'

function appCookie(request: Request) {
  return secure(request) ? '__Host-orbit_app' : 'orbit_app'
}

const appFailed = (error: string, cookies: string[] = []) => redirect(`/settings/git?error=${error}`, cookies)

async function startApp(request: Request): Promise<Response> {
  const form = await request.formData().catch(() => null)
  const field = (name: string) => {
    const value = form?.get(name)
    return typeof value === 'string' ? value.trim() : ''
  }
  // Where they came from: a project's name, or the New project page (lib/git.ts).
  const from = /^[a-z0-9_-]{1,40}$/.test(field('from')) ? field('from') : ''
  const replace = field('replace') === '1'
  const owner = await needNow('owner', request).catch(() => null)
  if (!owner) return appFailed('owner')
  const state = randomBytes(24).toString('hex')
  const { control } = await import('./control.ts')
  const started = await control<{ page: string }>({ action: 'git_app', op: 'start', state, org: field('org') || undefined, replace }, owner.login, 'dashboard', owner.role)
  if (!started.ok) {
    console.error(`the GitHub App: ${started.error}`)
    return appFailed(field('org') ? 'org' : 'start')
  }
  // GitHub's code is good for an hour.
  const saved = cookie(request, appCookie(request), `${state}.${replace ? 1 : 0}.${from}`, 3600)
  return new Response(started.result.page, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': saved } })
}

async function finishApp(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams
  const clear = cookie(request, appCookie(request), '', 0)
  const [state, replace, from] = (cookiesOf(request)[appCookie(request)] ?? '').split('.')
  const code = query.get('code')
  if (!code || !state || !same(state, query.get('state') ?? '')) return appFailed('expired', [clear])
  const owner = await needNow('owner', request).catch(() => null)
  if (!owner) return appFailed('owner', [clear])
  const { control } = await import('./control.ts')
  type Made = { html_url: string; owner: { id: number; login: string; type: string } }
  const made = await control<Made>({ action: 'git_app', op: 'finish', code, replace: replace === '1' }, owner.login, 'dashboard', owner.role)
  if (!made.ok) {
    console.error(`the GitHub App: ${made.error}`)
    return appFailed('finish', [clear])
  }
  github.forgetApp()
  const { html_url, owner: account } = made.result
  // They made it in this browser a moment ago, so the account it's under is theirs, unless it's an
  // organization's: then their own can be given on the Account page.
  if (account.type === 'User' && owner.userId !== null && owner.githubId === null) {
    const profile = { id: account.id, login: account.login, name: null, avatar: `https://avatars.githubusercontent.com/u/${account.id}?v=4` }
    await accounts.linkGithub(owner.userId, profile, { userId: owner.userId, login: owner.login, ip: fromOf(request).ip }).catch((e) => console.error(`linking a GitHub account: ${(e as Error).message}`))
    forget(owner.userId)
  }
  // Which repositories it may read is the one thing left, and GitHub's own page asks it. It sends
  // them back to Settings, Git (routes/_app.settings.git.tsx), which knows `from`.
  return redirect(`${html_url}/installations/new${from ? `?state=${from}` : ''}`, [clear])
}

async function signOut(request: Request): Promise<Response> {
  const token = cookiesOf(request)[sessionCookie(request)]
  if (token) {
    remembered.delete(token)
    await accounts.signOut(token).catch((e) => console.error(`sign-out: ${(e as Error).message}`))
  }
  return redirect('/sign-in', [cookie(request, sessionCookie(request), '', 0)])
}

const notFound = () => new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })

/** Redirect page visits only. Console protocols and callbacks belong on the console host. */
async function toDashboard(request: Request, pathname: string, handlerType: string): Promise<Response> {
  if (
    handlerType === 'serverFn' ||
    (request.method !== 'GET' && request.method !== 'HEAD') ||
    MCP_OPEN.test(pathname) ||
    /^\/(?:api|auth|oauth|\.well-known)(?:\/|$)/.test(pathname)
  ) return notFound()

  let origin = site.consoleOrigin
  if (!origin && enforced) {
    const app = await github.app().catch(() => null)
    if (app) origin = new URL(app.callback).origin
  }
  if (!origin || new URL(origin).host === hostOf(request)) return notFound()
  return redirect(`${origin}${pathname}${new URL(request.url).search}`, [], 308)
}

/* ── the gate ────────────────────────────────────────────────── */

/**
 * Decide a request before anything else runs: an answer of the gate's own (a
 * redirect to sign in, the sign-in flow's steps, a refusal), or null to let it
 * through to the page or function it asked for.
 */
export async function gate(request: Request, pathname: string, handlerType: string): Promise<Response | null> {
  // The public site (server/site.ts) has a host of its own (orbit.oopc.cc); the dashboard keeps its own.
  const host = hostOf(request)
  const reading = request.method === 'GET' || request.method === 'HEAD'
  if (site.unsupportedDownload(pathname)) return notFound()
  if (site.consoleHost && host !== site.consoleHost && !site.isPublicHost(host)) return notFound()
  if (handlerType !== 'serverFn') {
    const discovery = await import('./site-discovery.ts')
    const found = discovery.serveDiscovery(request, pathname, host)
    if (found) return found
  }
  if (site.isPublicHost(host)) {
    // Its pages are anyone's; anything else there (sign-in, the dashboard) is the dashboard's, at the dashboard's address.
    if (handlerType !== 'serverFn' && reading && (pathname === '/' || site.sitePage(pathname))) return null
    return toDashboard(request, pathname, handlerType)
  }
  if (handlerType !== 'serverFn' && reading && pathname === '/robots.txt') {
    // The dashboard's own address, and every preview of it, stay out of search engines.
    return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } })
  }
  if (handlerType !== 'serverFn' && site.sitePage(pathname)) {
    // On the dashboard's address the site's pages move to the site's; with no site, there are none.
    if (!site.publicSite || !reading) return new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    const url = new URL(request.url)
    return redirect(`${site.publicOrigin}${url.pathname}${url.search}`, [], 308)
  }
  // Only this small API serves workspace sessions. The pre-existing global APIs and
  // server functions have installation-wide authority and require a system administrator.
  if (process.env.ORBIT_SPACES === '1' || process.env.ORBIT_ADMIN_EMAIL) {
    const spaces = await import('./space-api.ts')
    const hook=/^\/api\/workspaces\/([a-z0-9-]{1,40})\/deploy-hooks\/(prj-[0-9a-f]{32})\/([^/]+)\/([^/]+)$/.exec(pathname)
    if(hook)return (await import('./space-automation.ts')).handleDeployHookCallback(request,hook[1],hook[2],hook[3],hook[4])
    const gitEvent=/^\/api\/github\/workspaces\/([a-z0-9-]{1,40})\/(prj-[a-f0-9]{32})$/.exec(pathname)
    if(gitEvent)return (await import('./space-git-webhook.ts')).handleSpaceGitWebhook(request,{slug:gitEvent[1],projectId:gitEvent[2]})
    const machine = /^\/(api\/v1|mcp)\/workspaces\/([a-z0-9-]{1,40})$/.exec(pathname)
    if (machine) return spaces.spaceMachine(request, machine[2], machine[1] === 'mcp')
    if (pathname === '/api/spaces') return spaces.spaceApi(request)
    if (pathname.startsWith('/api/v1/') || pathname === '/mcp' || pathname.startsWith('/mcp/') || pathname.startsWith('/oauth/')) return notFound()
    if (pathname === '/sign-out' && request.method === 'POST') {
      const clear = await spaces.logout(request)
      const response = await signOut(request)
      response.headers.append('set-cookie', clear)
      return response
    }
    if (pathname === LINK_PATH && request.method === 'POST' && !sample) return finishLink(request)
    if (pathname === '/sign-in') return reading ? null : notFound()
    if (pathname === PASSWORD_PATH || pathname === '/auth/github' || pathname === '/settings/email') return notFound()
    const session = await spaces.session(request)
    if (pathname === CALLBACK_PATH && session && request.method === 'GET') {
      return (await import('./space-grants.ts')).finishWorkspaceGit(request,session)
    }
    const isSpace = pathname === '/workspaces' || pathname.startsWith('/w/')
    if (session) {
      if (reading && isSpace && handlerType !== 'serverFn') {
        if (pathname !== '/workspaces') {
          const slug = pathname.split('/')[2]
          if (!slug) return notFound()
          try {
            const {spaces: available} = await (await import('./space-directory.ts')).directory(session.userId)
            if (!available.some(s => s.id === slug)) {
              const legacy = available.find(s => s.slug === slug)
              if (!legacy) return notFound()
              return redirect('/w/' + legacy.id + pathname.slice(3 + slug.length) + new URL(request.url).search)
            }
          } catch { return notFound() }
        }
        return null
      }
      if (pathname === '/' && reading && new URL(request.url).searchParams.get('instance') !== '1') {
        return redirect(await spaces.home(session.userId, session.last))
      }
      const { user, spaces: available } = await (await import('./space-directory.ts')).directory(session.userId)
      // Existing GitHub installations may still use this landing URL. It never grants access.
      if (handlerType !== 'serverFn' && reading && pathname === '/settings/git') {
        const current = available.find(space => space.slug === session.last) ?? available[0]
        if (!current) return redirect('/workspaces')
        const page = current.role === 'owner' || current.role === 'admin' ? 'git' : 'dashboard'
        return redirect('/w/' + current.id + '/' + page)
      }
      if (!user.admin) return notFound()
      // Keep installation tools separate. An unscoped URL cannot identify a workspace
      // by the most recent tab, especially when two spaces share a project name.
      if (handlerType !== 'serverFn' && reading) {
        if (pathname === '/' || pathname === '/settings') return redirect('/infrastructure')
        if (pathname === '/settings/integrations') return redirect('/settings/deployments')
        if (!instancePage(pathname) && !pathname.startsWith('/auth/')) return notFound()
      }
      identified.set(request, { viewer: { userId: null, githubId: null, login: user.email, name: user.name, avatar: null, role: 'owner', via: 'local' }, token: null })
      return null
    }
    // A local emergency link cannot manufacture a workspace membership.
    if (!isSpace && !sample && (await identify(request))?.viewer.role === 'owner') return null
    if (handlerType === 'serverFn' || pathname.startsWith('/api/')) return Response.json({ error: 'unauthorized' }, {status:401})
    return redirect('/sign-in?next=' + encodeURIComponent(pathname))
  }
  if (!enforced) return null
  const app = await github.app().catch((e) => {
    console.error(`the GitHub App's record: ${(e as Error).message}`)
    return null
  })
  const url = new URL(request.url)
  const method = request.method

  if (app) {
    if (pathname === '/auth/github' && method === 'GET') return startGithub(request, app)
    if (pathname === CALLBACK_PATH && method === 'GET') return finishGithub(request, app)
  }
  if (method === 'POST' && pathname === LINK_PATH) return finishLink(request)
  if (method === 'POST' && pathname === PASSWORD_PATH) return finishPassword(request)
  if (method === 'POST' && pathname === APP_PATH) return startApp(request)
  if (method === 'GET' && pathname === CREATED_PATH) return finishApp(request)
  if (pathname === '/sign-out' && method === 'POST') return signOut(request)
  if (pathname === '/sign-in' && method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 404 })

  // These prove themselves another way: a build with its deployment's key (sending lines, or asking
  // how far the log got: server/builds.ts), GitHub with its signature.
  if ((method === 'POST' || method === 'GET') && /^\/api\/builds\/[0-9a-f]{8}\/log$/.test(pathname)) return null
  if (method === 'POST' && pathname === '/api/github/webhook') return null
  // A deploy hook's address is its own proof: the secret in it (server/deploy-hooks.ts).
  if ((method === 'GET' || method === 'POST') && /^\/api\/deploy-hooks\/[^/]+\/[^/]+$/.test(pathname)) return null
  // A terminal with its token, or one asking to sign in (routes/api.v1.$.ts checks which).
  if (pathname.startsWith('/api/v1/')) return null
  // A chat app with its token, or signing in: each address checks what it's sent (server/mcp/). The page that approves one isn't among them.
  if (MCP_OPEN.test(pathname)) return null
  // Where the routers send visitors of a protected deployment: a member is let in once signed in,
  // anyone with the password at once (routes/protection.ts decides).
  if (pathname === '/protection' && (method === 'GET' || method === 'HEAD' || method === 'POST')) return null

  let found
  try {
    found = await identify(request)
  } catch (e) {
    console.error(`sessions: ${(e as Error).message}`)
    if (handlerType === 'serverFn') return Response.json({ error: "The dashboard can't reach its database right now." }, { status: 503 })
    if (pathname !== '/sign-in') return redirect('/sign-in?error=database')
    found = null
  }
  if (pathname === '/sign-in') return found ? redirect(safeNext(url.searchParams.get('next'))) : null
  if (found) return null
  if (handlerType === 'serverFn') return Response.json({ error: 'Sign in again' }, { status: 401 })
  return redirect(`/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`)
}
