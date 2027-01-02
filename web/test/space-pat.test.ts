import './as-built.ts'
import assert from 'node:assert/strict'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { zipSync, strToU8 } from 'fflate'
import { test } from 'node:test'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { send, under } from '../src/server/preview-table.ts'
Object.assign(process.env, {
  ORBIT_DATA: '',
  ORBIT_SPACES: '1',
  ORBIT_WORKSPACE_GIT: '0',
  ORBIT_REGISTRATION: 'open',
  ORBIT_SPACE_CREATE: 'open',
  AWS_ENDPOINT_URL: 'http://127.0.0.1:9003',
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
})
const { createSpace, directory, loginEmail } = await import('../src/server/space-directory.ts')
const { createProject } = await import('../src/server/space-projects.ts')
const { handleGit } = await import('../src/server/space-git.ts')
const { repositoryGrants } = await import('../src/server/space-grants.ts')
const { pollMinutes, pollPatJobs } = await import('../src/server/space-pat-deploy.ts')
const { readPat } = await import('../src/server/space-pat.ts')
const { get, put, write } = await import('../src/server/web-table.ts')
test('polling is opt-in and validates allowed minutes', () => {
  assert.equal(pollMinutes(undefined), 0)
  for (const n of [0, 1, 5, 15, 30, 60]) assert.equal(pollMinutes(String(n)), n)
  for (const n of [null, true, {}, -1, 3, 10, 61, '']) assert.throws(() => pollMinutes(n))
})
test('workspace PAT lifecycle without an App, encrypted storage and polling baseline', async () => {
  DynamoDBClient.prototype.send = send as never
  const token = 'ghp_' + 'a'.repeat(36)
  const repo = {
    full_name: 'demo/api',
    id: 55,
    default_branch: 'main',
    description: 'Demo API',
    language: 'TypeScript',
    private: true,
    pushed_at: '2026-12-31T12:00:00Z',
  }
  let accessible = [repo, { ...repo, full_name: 'demo/docs', id: 56 }, { ...repo, full_name: 'demo/tools', id: 57 }]
  let branches = 0
  let sha = 'a'.repeat(40)
  let builds = 0
  LambdaClient.prototype.send = (async (command: { input: { Payload: Uint8Array } }) => {
    const text = new TextDecoder().decode(command.input.Payload)
    assert.ok(!text.includes('ghp_'))
    const request = JSON.parse(text)
    assert.ok(['upload_url', 'deploy'].includes(request.action))
    if (request.action === 'deploy') builds++
    const result = request.action === 'deploy' ? { id: '1234abcd', project: request.project } : { exists: true }
    return { Payload: new TextEncoder().encode(JSON.stringify({ ok: true, result })) }
  }) as never
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname
    if (path === '/user') return Response.json({ login: 'demo', id: 5 })
    if (path === '/user/repos') return Response.json(accessible)
    if (path === '/repos/demo/api') return Response.json(repo)
    if (path === '/repos/demo/api/branches/main') {
      branches++
      return Response.json({ name: 'main', commit: { sha } })
    }
    if (path === '/repositories/55/zipball/' + sha)
      return new Response(new Uint8Array(zipSync({ 'demo-api-abc/hello.txt': strToU8('hello') })))
    throw Error('unexpected request')
  }
  const user = await loginEmail('owner@example.test')
  await createSpace(user.id, 'Pat', 'pat')
  const dir = await directory(user.id, 'pat')
  const space = dir.current!
  const project = await createProject(user.id, space, 'api')
  const view = { ...dir, projects: [project], appsDomain: 'apps.example.test' }
  const manage = (op: string, data = {}) => repositoryGrants(view, { op, ...data }, 'login')
  const call = (op: string, data = {}) => handleGit(view, { op, id: project.id, ...data })
  const config = { token, name: 'Example' }
  await assert.rejects(
    repositoryGrants({ ...view, current: { ...space, role: 'viewer' } }, { op: 'tokenVerify', token }, 'login'),
    /forbidden/,
  )
  await assert.rejects(manage('tokenVerify', { token: 'not-a-token' }), /invalid_request/)
  await manage('tokenSave', config)
  const [row] = under('workspace-pat#')
  assert.ok(!JSON.stringify(row).includes(token))
  const id = row.id
  assert.equal(row.bindings, 0)
  assert.equal(row.login, 'demo')
  assert.equal(await readPat(space.id, id, repo.full_name), token)
  await assert.rejects(readPat('other', id, repo.full_name))
  assert.ok(!JSON.stringify(await manage('list')).includes(token))
  const sources = (await manage('sources')) as {
    tokens: { id: string; name: string; repos: { repository: string; authorized: boolean; description?: string; language?: string; private?: boolean; pushedAt?: number }[] }[]
    apps: unknown[]
  }
  assert.equal(sources.tokens.length, 1)
  assert.equal(sources.tokens[0].id, id)
  assert.equal(sources.tokens[0].repos.length, 3)
  assert.deepEqual(
    { ...sources.tokens[0].repos[0], authorized: undefined },
    {
      repository: 'demo/api',
      repositoryId: 55,
      branch: 'main',
      description: 'Demo API',
      language: 'TypeScript',
      private: true,
      pushedAt: Date.parse('2026-12-31T12:00:00Z'),
      authorized: undefined,
    },
  )
  assert.equal(sources.tokens[0].repos[0].authorized, false)
  assert.equal(sources.apps.length, 0)
  assert.ok(!JSON.stringify(sources).includes(token))
  const grant = (await manage('authorize', { tokenId: id, repository: 'demo/api' })) as { repository: string; tokenId: string; branch: string; enabled: boolean }
  assert.equal(grant.repository, 'demo/api')
  assert.equal(grant.tokenId, id)
  assert.equal(grant.branch, 'main')
  assert.equal(grant.enabled, true)
  assert.deepEqual(await manage('authorize', { tokenId: id, repository: 'demo/api' }), grant)
  await assert.rejects(manage('authorize', { tokenId: id, repository: 'other/missing' }), /forbidden/)
  await assert.rejects(manage('authorize', { tokenId: 'f'.repeat(32), repository: 'demo/api' }), /not_found/)
  await assert.rejects(manage('authorize', { tokenId: id, repository: 'not a repo' }), /invalid_request/)
  const authorized = (await manage('sources')) as typeof sources
  assert.equal(authorized.tokens[0].repos.find((item) => item.repository === 'demo/api')!.authorized, true)
  assert.equal(authorized.tokens[0].repos.find((item) => item.repository === 'demo/docs')!.authorized, false)
  await call('connect', { repository: repo.full_name, interval: 5 })
  assert.equal(under('workspace-pat#')[0].bindings, 1)
  await assert.rejects(manage('tokenRemove', { id }), /conflict/)
  const saved = under('workspace-pat#')[0]
  const rotatedToken = 'ghp_' + 'b'.repeat(36)
  accessible = accessible.filter((item) => item.id !== 55)
  await assert.rejects(manage('tokenSave', { ...config, id, token: rotatedToken }), /conflict/)
  accessible = [repo, { ...repo, full_name: 'demo/docs', id: 56 }, { ...repo, full_name: 'demo/tools', id: 57 }]
  await manage('tokenSave', { ...config, id, token: rotatedToken })
  assert.equal(await readPat(space.id, id, repo.full_name), rotatedToken)
  const rotated = under('workspace-pat#')[0]
  assert.notEqual(rotated.secret, saved.secret)
  assert.equal(rotated.bindings, 1)
  assert.equal(rotated.repositories, undefined)
  assert.ok(!JSON.stringify(await manage('sources')).includes(rotatedToken))
  const first = (await get({ pk: 'workspace-git-grants#' + space.id, sk: 'repo#demo/api' }))!
  await manage('disable', { repository: first.repository, revision: first.revision })
  assert.deepEqual(await get({ pk: first.pk, sk: first.sk }), { ...first, enabled: false })
  await manage('enable', { repository: first.repository, revision: first.revision })
  const state = await call('list')
  assert.ok('connections' in state)
  const link = state.connections[0]
  assert.ok('interval' in link)
  assert.equal(link.interval, 5)
  const jobKey = { pk: 'workspace-pat-polls', sk: 'app#' + space.id + '#' + project.id }
  const job = await get(jobKey)
  assert.ok(job)
  await write(put({ ...job, ...jobKey, due: 0 }))
  await pollPatJobs()
  assert.equal(branches, 2)
  await pollPatJobs()
  assert.equal(branches, 2)
  assert.equal(builds, 0)
  const info = JSON.stringify(await manage('connections'))
  assert.ok(info.includes('Example') && !info.includes('ghp_') && !info.includes(row.secret))
  sha = 'b'.repeat(40)
  for (let i = 0; i < 2; i++) {
    await write(put({ ...job, ...jobKey, due: 0 }))
    await Promise.all([pollPatJobs(), pollPatJobs()])
    assert.equal(builds, 1)
  }
  assert.deepEqual(await call('deploy', { revision: link.revision }), { id: '1234abcd' })
  assert.equal(builds, 2)
  await call('update', { revision: link.revision, branch: 'main', interval: 0 })
  assert.equal(await get(jobKey), null)
  const next = await call('list')
  assert.ok('connections' in next)
  await call('disconnect', { revision: next.connections[0].revision })
  await manage('tokenRemove', { id })
  assert.equal(under('workspace-pat#').length, 0)
})
