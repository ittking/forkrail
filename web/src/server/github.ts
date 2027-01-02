/*
 * The install's GitHub App, as the dashboard uses it: signing people in, looking
 * a username up, and checking that a webhook came from GitHub.
 *
 * `orbit git setup` makes the app and stores what's read here (crates/cli/
 * src/github.rs): the app's record and the install's owners as plain SSM
 * parameters, the client secret and the webhook secret as SecureStrings this
 * server's role may decrypt. The app's private key isn't among them and this
 * server can't read it.
 *
 * Signing in is GitHub's web flow with PKCE. The token GitHub hands back is
 * used once, to ask who the person is, and then dropped: the dashboard keeps
 * its own sessions and no GitHub token.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { cached, parameter, secret } from './aws.ts'
import type { Profile } from './accounts.ts'

export type App = {
  id: number
  slug: string
  name: string
  client_id: string
  html_url: string
  owner: { id: number; login: string; type?: string }
  /** Where GitHub sends people back after signing in (the first of `callbacks`). */
  callback: string
  callbacks: string[]
  webhook: string
}

export type InstallOwner = { id: number; login: string; name?: string }

/** Development only: a stand-in for GitHub and its app at another address, configured by environment. */
const dev = (name: string) => process.env[name]
const GITHUB = dev('ORBIT_GITHUB_URL') ?? 'https://github.com'
const API = dev('ORBIT_GITHUB_API_URL') ?? 'https://api.github.com'
const TIMEOUT_MS = 10_000

/** The install's app, or null before `orbit git setup`. Asked again every minute. */
export const app = cached(60_000, async (): Promise<App | null> => {
  const text = dev('ORBIT_GITHUB_APP') ?? (await parameter('/orbit/github/app'))
  return text ? (JSON.parse(text) as App) : null
})

/** The GitHub accounts that own the install (`orbit owners`): always let in, as owners. */
export const installOwners = cached(60_000, async (): Promise<InstallOwner[]> => {
  const text = dev('ORBIT_OWNERS') ?? (await parameter('/orbit/web/owners'))
  return text ? (JSON.parse(text) as InstallOwner[]) : []
})

const clientSecret = cached(10 * 60_000, async () => dev('ORBIT_GITHUB_CLIENT_SECRET') ?? secret('/orbit/web/github-client-secret'))
const webhookSecret = cached(10 * 60_000, async () => dev('ORBIT_GITHUB_WEBHOOK_SECRET') ?? secret('/orbit/web/github-webhook-secret'))

/** Forget all of it, after the app was made or made again. */
export function forgetApp() {
  for (const kept of [app, installOwners, clientSecret, webhookSecret]) kept.clear()
}

const b64url = (bytes: Buffer) => bytes.toString('base64url')

/** PKCE: the challenge GitHub is given for a verifier only this server knows. */
export function challengeOf(verifier: string) {
  return b64url(createHash('sha256').update(verifier).digest())
}

/** Where to send someone to sign in. */
export function authorizeUrl(a: App, redirectUri: string, state: string, verifier: string) {
  const q = new URLSearchParams({
    client_id: a.client_id,
    redirect_uri: redirectUri,
    state,
    code_challenge: challengeOf(verifier),
    code_challenge_method: 'S256',
  })
  return `${GITHUB}/login/oauth/authorize?${q}`
}

function profileOf(u: { id: number; login: string; name?: string | null; avatar_url?: string | null }): Profile {
  return { id: u.id, login: u.login, name: u.name ?? null, avatar: u.avatar_url ?? null }
}

/** Finish a sign-in: trade GitHub's code for a token, ask who it's for, and drop the token. */
export async function whoSignedIn(a: App, code: string, redirectUri: string, verifier: string): Promise<Profile> {
  const access_token = await exchangeCode(a, code, redirectUri, verifier)
  return fetchProfile(access_token)
}

async function exchangeCode(a: App, code: string, redirectUri: string, verifier: string) {
  const answer = await fetch(`${GITHUB}/login/oauth/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: a.client_id,
      client_secret: await clientSecret(),
      code,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const token = (await answer.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string }
  if (!answer.ok || !token.access_token)
    throw new Error(`GitHub refused the sign-in: ${token.error_description ?? token.error ?? `HTTP ${answer.status}`}`)
  return token.access_token
}

async function fetchProfile(accessToken: string) {
  const me = await fetch(`${API}/user`, {
    headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${accessToken}`, 'user-agent': 'orbit-dashboard' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!me.ok) throw new Error(`GitHub didn't say who signed in: HTTP ${me.status}`)
  const user = (await me.json()) as { id: number; login: string; name?: string | null; avatar_url?: string | null; type?: string }
  if (!Number.isInteger(user.id) || !user.login) throw new Error("GitHub's answer names nobody")
  return profileOf(user)
}

/**
 * The account behind a username, from GitHub's public API, or null if there's
 * none. Asked as the app (its client id and secret) where that works, for
 * GitHub's higher limit: without it the limit is 60 an hour for the address,
 * and Lambda's addresses are shared.
 */
export async function lookup(login: string): Promise<(Profile & { organization: boolean }) | null> {
  const name = login.trim().replace(/^@/, '')
  if (!/^[A-Za-z0-9-]{1,39}$/.test(name)) return null
  const ask = (authorization?: string) =>
    fetch(`${API}/users/${name}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'orbit-dashboard', ...(authorization ? { authorization } : {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  const a = await app()
  let answer = a ? await ask(`Basic ${Buffer.from(`${a.client_id}:${await clientSecret()}`).toString('base64')}`) : await ask()
  if (a && answer.status === 401) answer = await ask()
  if (answer.status === 404) return null
  if (!answer.ok)
    throw new Error(
      answer.status === 403 || answer.status === 429
        ? 'GitHub is limiting look-ups from here for now: try again in a few minutes'
        : `GitHub answered HTTP ${answer.status}`,
    )
  const user = (await answer.json()) as { id: number; login: string; name?: string | null; avatar_url?: string | null; type?: string }
  return { ...profileOf(user), organization: user.type === 'Organization' }
}

/** Whether `body` was signed by GitHub with the app's webhook secret (`x-hub-signature-256`). */
export async function signedByGithub(body: string, signature: string | null): Promise<boolean> {
  if (!signature?.startsWith('sha256=')) return false
  const want = Buffer.from(
    createHmac('sha256', await webhookSecret())
      .update(body)
      .digest('hex'),
  )
  const got = Buffer.from(signature.slice('sha256='.length))
  return want.length === got.length && timingSafeEqual(want, got)
}

export type WorkspaceRepository = {
  repository: string
  repositoryId: number
  branch: string
  description?: string
  language?: string
  private?: boolean
  pushedAt?: number
}
export type WorkspaceInstallation = {
  installationId: number
  account: string
  repos: WorkspaceRepository[]
}

// Only expose repositories the signed-in person can administer. Never persist the OAuth token.
export async function workspaceRepositories(
  a: App,
  code: string,
  uri: string,
  verifier: string,
): Promise<{ login: string; installations: WorkspaceInstallation[] }> {
  const token = await exchangeCode(a, code, uri, verifier)
  const signal = AbortSignal.timeout(30000)
  async function pages<T>(path: string, field: string): Promise<T[]> {
    const result: T[] = []
    for (let page = 1; ; page++) {
      const response = await fetch(API + path + '?per_page=100&page=' + page, {
        headers: { accept: 'application/vnd.github+json', authorization: 'Bearer ' + token, 'user-agent': 'orbit-dashboard' },
        signal,
        redirect: 'error',
      })
      if (!response.ok) throw Error('unavailable')
      const items = (await response.json())[field]
      if (!Array.isArray(items)) throw Error('unavailable')
      result.push(...items)
      if (items.length < 100) return result
    }
  }
  const response = await fetch(API + '/user', {
    headers: { accept: 'application/vnd.github+json', authorization: 'Bearer ' + token, 'user-agent': 'orbit-dashboard' },
    signal,
    redirect: 'error',
  })
  if (!response.ok) throw Error('unavailable')
  const profile = (await response.json()) as { login?: unknown }
  const login = typeof profile.login === 'string' ? profile.login : ''
  const installs = await pages<{
    id: number
    app_id: number
    suspended_at: string | null
    account?: { login?: string }
  }>('/user/installations', 'installations')
  const installations: WorkspaceInstallation[] = []
  for (const installation of installs) {
    if (installation.app_id !== a.id || installation.suspended_at || !Number.isSafeInteger(installation.id)) continue
    const rows = await pages<{
      id: number
      full_name: string
      permissions?: { admin: boolean }
      default_branch?: string
      description?: string | null
      language?: string | null
      private?: boolean
      pushed_at?: string | null
    }>(
      '/user/installations/' + installation.id + '/repositories',
      'repositories',
    )
    const repos: WorkspaceRepository[] = []
    for (const r of rows) {
      if (r.permissions?.admin !== true || !Number.isSafeInteger(r.id) || !r.full_name) continue
      const repo: WorkspaceRepository = {
        repository: r.full_name,
        repositoryId: r.id,
        branch: r.default_branch || 'main',
      }
      if (r.description?.trim()) repo.description = r.description.trim().slice(0, 500)
      if (r.language?.trim()) repo.language = r.language.trim().slice(0, 40)
      if (typeof r.private === 'boolean') repo.private = r.private
      if (r.pushed_at) {
        const pushedAt = Date.parse(r.pushed_at)
        if (Number.isFinite(pushedAt)) repo.pushedAt = pushedAt
      }
      repos.push(repo)
    }
    if (repos.length) {
      installations.push({
        installationId: installation.id,
        account: installation.account?.login || repos[0].repository.split('/')[0],
        repos,
      })
    }
  }
  return { login, installations }
}
