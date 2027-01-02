import assert from 'node:assert/strict'
import { test } from 'node:test'
import { patCatalog, patHead } from '../src/server/space-pat-client.ts'

const classic = 'ghp_' + 'A'.repeat(36)
const fineGrained = 'github_pat_' + 'B'.repeat(22) + '_' + 'C'.repeat(59)
const sha = '0ab1'.repeat(10)
const repo = {
  id: 42,
  full_name: 'Acme/service',
  default_branch: 'main',
  description: '  Service API  ',
  language: 'TypeScript',
  private: true,
  pushed_at: '2026-12-30T12:00:00Z',
}

test('catalog validates the user, paginates on GitHub, and returns only requested metadata', async (t) => {
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    urls.push(input)
    assert.equal(init.method, 'GET')
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + fineGrained)
    assert.ok(init.signal instanceof AbortSignal)
    switch (urls.length) {
      case 1:
        return Response.json({ login: 'tester', id: 7, email: 'ignored@example.test' })
      case 2:
        return Response.json([repo], {
          headers: { link: '<https://api.github.com/user/repos?per_page=100&page=2>; rel="next", <https://api.github.com/user/repos?per_page=100&page=2>; rel="last"' },
        })
      case 3:
        return Response.json([repo, { id: 51, full_name: 'Acme/site', default_branch: 'release/current' }])
      default:
        throw new Error('unexpected request')
    }
  })
  assert.deepEqual(await patCatalog(fineGrained), {
    login: 'tester',
    userId: 7,
    repos: [
      {
        repository: 'Acme/service',
        repositoryId: 42,
        branch: 'main',
        description: 'Service API',
        language: 'TypeScript',
        private: true,
        pushedAt: Date.parse('2026-12-30T12:00:00Z'),
      },
      { repository: 'Acme/site', repositoryId: 51, branch: 'release/current' },
    ],
  })
  assert.deepEqual(urls, [
    'https://api.github.com/user',
    'https://api.github.com/user/repos?per_page=100&page=1',
    'https://api.github.com/user/repos?per_page=100&page=2',
  ])
})

test('catalog never follows foreign, looping, or credential-bearing pagination links', async (t) => {
  for (const target of [
    'https://example.test/user/repos?page=2',
    'https://api.github.com/repos?page=2',
    'https://api.github.com/user/repos?page=1',
    'https://user:pass@api.github.com/user/repos?page=2',
  ]) {
    const mock = t.mock.method(globalThis, 'fetch', async (url: string) => {
      if (url.endsWith('/user')) return Response.json({ login: 'tester', id: 7 })
      return Response.json([repo], { headers: { link: `<${target}>; rel="next"` } })
    })
    try {
      await assert.rejects(patCatalog(classic), { message: 'unavailable' })
      assert.equal(mock.mock.callCount(), 2)
    } finally {
      mock.mock.restore()
    }
  }
})

test('head encodes a branch path and binds its exact SHA to the repository ID', async (t) => {
  const urls: string[] = []
  const branch = 'feature/目标#2'
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    urls.push(url)
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + classic)
    return Response.json(url.includes('/branches/') ? { name: branch, commit: { sha } } : repo)
  })
  assert.equal(await patHead(classic, 'acme/service', 42, branch), sha)
  assert.deepEqual(urls, [
    'https://api.github.com/repos/acme/service',
    'https://api.github.com/repos/acme/service/branches/feature%2F%E7%9B%AE%E6%A0%87%232',
    'https://api.github.com/repos/acme/service',
  ])
})

test('head rejects reused repository names, nonexact branches, and malformed SHAs', async (t) => {
  let calls = 0
  let mode: 'repo' | 'branch' | 'sha' | 'swap' = 'repo'
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls++
    if (url.includes('/branches/'))
      return Response.json({ name: mode === 'branch' ? 'MAIN' : 'main', commit: { sha: mode === 'sha' ? 'abc' : sha } })
    return Response.json(mode === 'repo' || (mode === 'swap' && calls === 3) ? { ...repo, id: 99 } : repo)
  })
  await assert.rejects(patHead(classic, repo.full_name, 42, 'main'), { message: 'forbidden' })
  assert.equal(calls, 1)
  mode = 'branch'
  await assert.rejects(patHead(classic, repo.full_name, 42, 'main'), { message: 'forbidden' })
  mode = 'sha'
  await assert.rejects(patHead(classic, repo.full_name, 42, 'main'), { message: 'unavailable' })
  mode = 'swap'
  calls = 0
  await assert.rejects(patHead(classic, repo.full_name, 42, 'main'), { message: 'forbidden' })
  assert.equal(calls, 3)
})

test('invalid inputs fail before fetching', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request') })
  for (const token of ['', classic + '\n', 'Bearer ' + classic, 'gho_' + 'A'.repeat(36), 'github_pat_bad'])
    await assert.rejects(patCatalog(token), { message: 'invalid_request' })
  for (const repository of ['https://github.com/acme/service', 'acme/..', 'acme/service?x=1', 'acme/%2fservice', 'acme/service/other'])
    await assert.rejects(patHead(classic, repository, 42, 'main'), { message: 'invalid_request' })
  for (const branch of ['../main', 'refs/heads/main', 'feature//a', 'feature/.hidden', 'a.lock', 'a\\b', 'a\ud800'])
    await assert.rejects(patHead(classic, repo.full_name, 42, branch), { message: 'invalid_request' })
  await assert.rejects(patHead(classic, repo.full_name, Number.MAX_SAFE_INTEGER + 1, 'main'), { message: 'invalid_request' })
  assert.equal(mock.mock.callCount(), 0)
})

test('redirects, failures, invalid JSON and timeouts expose only safe error codes', async (t) => {
  let reply = () => new Response('', { status: 302, headers: { location: 'https://example.test' } })
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error')
    init.signal?.throwIfAborted()
    return reply()
  })
  await assert.rejects(patCatalog(classic), { message: 'unavailable' })
  assert.equal(mock.mock.callCount(), 1)
  reply = () => new Response(classic, { status: 401 })
  await assert.rejects(patCatalog(classic), { message: 'forbidden' })
  reply = () => new Response(classic, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
  await assert.rejects(patCatalog(classic), { message: 'unavailable' })
  reply = () => new Response(classic, { status: 200 })
  await assert.rejects(patCatalog(classic), { message: 'unavailable' })
  reply = () => { throw new Error(classic) }
  await assert.rejects(patCatalog(classic), { message: 'unavailable' })
  const timeout = t.mock.method(AbortSignal, 'timeout', (delay: number) => {
    assert.ok(delay > 0 && delay <= 30_000)
    return AbortSignal.abort(new Error(classic))
  })
  await assert.rejects(patCatalog(classic), { message: 'unavailable' })
  assert.equal(timeout.mock.callCount(), 2)
})
