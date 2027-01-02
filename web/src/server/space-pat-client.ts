import { branchProblem } from '../lib/git.ts'

const origin = 'https://api.github.com'
const pageSize = 100
const requestTimeout = 8_000
const operationTimeout = 30_000
const loginPattern = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i
const repositoryPattern = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/(?!\.{1,2}$)[a-z\d_.-]{1,100}$/i
const tokenPattern = /^(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59})$/
const shaPattern = /^[a-f\d]{40}$/

type ErrorCode = 'invalid_request' | 'forbidden' | 'unavailable'
export type PatRepo = {
  repository: string
  repositoryId: number
  branch: string
  description?: string
  language?: string
  private?: boolean
  pushedAt?: number
}

function repositoryMeta(row: Record<string, unknown>) {
  const meta: Omit<PatRepo, 'repository' | 'repositoryId' | 'branch'> = {}
  if (typeof row.description === 'string' && row.description.trim()) meta.description = row.description.trim().slice(0, 500)
  if (typeof row.language === 'string' && row.language.trim()) meta.language = row.language.trim().slice(0, 40)
  if (typeof row.private === 'boolean') meta.private = row.private
  if (typeof row.pushed_at === 'string') {
    const pushedAt = Date.parse(row.pushed_at)
    if (Number.isFinite(pushedAt)) meta.pushedAt = pushedAt
  }
  return meta
}

function fail(code: ErrorCode): never {
  throw new Error(code)
}

function auth(token: string) {
  if (typeof token !== 'string' || !tokenPattern.test(token)) fail('invalid_request')
  const deadline = AbortSignal.timeout(operationTimeout)
  return async (path: string) => {
    let response: Response
    try {
      response = await fetch(origin + path, {
        method: 'GET',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(requestTimeout)]),
        headers: {
          accept: 'application/vnd.github+json',
          authorization: 'Bearer ' + token,
          'x-github-api-version': '2022-11-28',
        },
      })
    } catch {
      fail('unavailable')
    }
    if (response.status !== 200) {
      // Authentication failures, masked private resources, and missing branch access.
      if (
        [401, 403, 404, 451].includes(response.status) &&
        !(response.status === 403 && (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))
      )
        fail('forbidden')
      fail('unavailable')
    }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      fail('unavailable')
    }
    return { body, link: response.headers.get('link') }
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('unavailable')
  return value as Record<string, unknown>
}

function validId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function validRepository(value: unknown): value is string {
  return typeof value === 'string' && repositoryPattern.test(value)
}

function branchSegment(value: unknown, code: ErrorCode): string {
  if (
    typeof value !== 'string' ||
    !value ||
    branchProblem(value) ||
    value.startsWith('-') ||
    value.startsWith('refs/') ||
    value.endsWith('.') ||
    value.includes('@{') ||
    value === '@' ||
    value.split('/').some((part) => part.startsWith('.') || part.endsWith('.lock'))
  )
    fail(code)
  try {
    return encodeURIComponent(value)
  } catch {
    fail(code)
  }
}

function nextPage(link: string | null, page: number): number | null {
  if (!link) return null
  const next = link.split(',').filter((entry) => /;\s*rel\s*=\s*(?:"next"|next)(?:\s*;|\s*$)/i.test(entry))
  if (!next.length) return null
  const target = next[0].match(/^\s*<([^>]+)>/)
  if (next.length !== 1 || !target) fail('unavailable')
  let url: URL
  try {
    url = new URL(target[1])
  } catch {
    fail('unavailable')
  }
  const pages = url.searchParams.getAll('page')
  if (url.origin !== origin || url.pathname !== '/user/repos' || url.username || url.password || url.hash || pages.length !== 1 || pages[0] !== String(page + 1))
    fail('unavailable')
  // Rebuild the URL ourselves. No credentials are sent to a Link target verbatim.
  return page + 1
}

export async function patCatalog(token: string): Promise<{ login: string; userId: number; repos: PatRepo[] }> {
  const get = auth(token)
  const { login, id: userId } = object((await get('/user')).body)
  if (typeof login !== 'string' || !loginPattern.test(login) || !validId(userId)) fail('unavailable')

  const repos = new Map<number, PatRepo>()
  for (let page: number | null = 1; page !== null; ) {
    const { body, link } = await get(`/user/repos?per_page=${pageSize}&page=${page}`)
    if (!Array.isArray(body) || body.length > pageSize) fail('unavailable')
    for (const row of body) {
      const item = object(row)
      const { full_name: repository, id: repositoryId, default_branch: branch } = item
      if (!validRepository(repository) || !validId(repositoryId) || typeof branch !== 'string') fail('unavailable')
      branchSegment(branch, 'unavailable')
      const previous = repos.get(repositoryId)
      if (previous && previous.repository.toLowerCase() !== repository.toLowerCase()) fail('unavailable')
      repos.set(repositoryId, { repository, repositoryId, branch, ...repositoryMeta(item) })
    }
    page = nextPage(link, page)
  }
  return { login, userId, repos: [...repos.values()] }
}

export async function patHead(token: string, repository: string, repositoryId: number, branch: string): Promise<string> {
  if (!validRepository(repository) || !validId(repositoryId)) fail('invalid_request')
  const segment = branchSegment(branch, 'invalid_request')
  const get = auth(token)
  const path = '/repos/' + repository.split('/').map(encodeURIComponent).join('/')
  const checkRepository = async () => {
    const { id, full_name } = object((await get(path)).body)
    if (!validId(id) || !validRepository(full_name)) fail('unavailable')
    if (id !== repositoryId || full_name.toLowerCase() !== repository.toLowerCase()) fail('forbidden')
  }
  // GitHub's branch route selects by name. Check the repository ID on both sides of the read.
  await checkRepository()
  const head = object((await get(path + '/branches/' + segment)).body)
  if (head.name !== branch) fail('forbidden')
  const { sha } = object(head.commit)
  if (typeof sha !== 'string' || !shaPattern.test(sha) || sha === '0'.repeat(40)) fail('unavailable')
  await checkRepository()
  return sha
}
