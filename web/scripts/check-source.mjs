// Local integration test. Build orbit-cli in debug mode first. No GitHub or control calls.
import '../test/as-built.ts'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { zipSync, strToU8 } from 'fflate'
import { send, seed } from '../src/server/preview-table.ts'
const origin = 'http://127.0.0.1:3041'
Object.assign(process.env, {
  ORBIT_DATA: '',
  ORBIT_LOCAL_CONSOLE: '1',
  ORBIT_CONSOLE_ORIGIN: origin,
  ORBIT_SPACES: '1',
  ORBIT_WORKSPACE_GIT: '0',
  ORBIT_REGISTRATION: 'open',
  ORBIT_SPACE_CREATE: 'open',
  AWS_ENDPOINT_URL: 'http://127.0.0.1:9003',
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
})
const { createSpace, loginEmail } = await import('../src/server/space-directory.ts')
const { spaceApi } = await import('../src/server/space-api.ts')
DynamoDBClient.prototype.send = send
const actions = []
LambdaClient.prototype.send = async (command) => {
  const request = JSON.parse(new TextDecoder().decode(command.input.Payload))
  actions.push(request.action)
  assert.ok(['project_new', 'settings', 'env_set', 'project_delete'].includes(request.action))
  return { Payload: new TextEncoder().encode(JSON.stringify({ ok: true, result: { project: request.project } })) }
}
const repo = { full_name: 'demo/site', id: 123, default_branch: 'main' }
let sha = 'a'.repeat(40)
const zip = zipSync({
  'demo-site/package.json': strToU8('{"workspaces":["apps/*"]}'),
  'demo-site/pnpm-lock.yaml': strToU8(''),
  'demo-site/apps/web/package.json': strToU8('{"scripts":{"build":"vite build"},"devDependencies":{"vite":"6"}}'),
  'demo-site/apps/docs/index.html': strToU8('<main>Test</main>'),
  'demo-site/apps/bad/package.json': strToU8('{'),
  'demo-site/apps/no/vercel.json': strToU8('{"framework":"unsupported-preset"}'),
})
globalThis.fetch = async (input) => {
  const path = new URL(String(input)).pathname
  if (path === '/user') return Response.json({ login: 'demo', id: 42 })
  if (path === '/user/repos') return Response.json([repo])
  if (path === '/repos/demo/site') return Response.json(repo)
  if (path === '/repos/demo/site/branches/main') return Response.json({ name: 'main', commit: { sha } })
  if (path === '/repositories/123/zipball/' + sha) return new Response(zip)
  throw Error('unexpected request')
}
const user = await loginEmail('test@example.test')
await createSpace(user.id, 'Fixture', 'fixture')
const cookie = '2'.repeat(64)
seed({
  pk: 'workspace-session#' + createHash('sha256').update(cookie).digest('hex'),
  sk: 'login',
  userId: user.id,
  loginId: 'test',
  expires: Date.now() + 600000,
})
async function call(action, data, expected = 200) {
  const response = await spaceApi(
    new Request(origin + '/api/spaces', {
      method: 'POST',
      headers: { origin, host: '127.0.0.1:3041', cookie: 'orbit_local_space=' + cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'fixture', action, ...data }),
    }),
  )
  const value = await response.json()
  assert.equal(response.status, expected, action + ' ' + (data.op ?? '') + ' ' + (value.error ?? ''))
  return value
}
await call('grants', { op: 'tokenSave', token: 'ghp_' + 'a'.repeat(36), name: 'Test', repositoryIds: [123] })
const { tokens } = await call('grants', { op: 'connections' })
assert.equal(tokens[0].canAdd, true)
const workspaceId = (await call('view', {})).current.id
const old = await import('../src/server/web-table.ts').then((m) =>
  m.get({ pk: 'workspace-pat#' + workspaceId, sk: 'token#' + tokens[0].id }),
)
delete old.addedBy
seed(old)
const existing = await call('grants', { op: 'connections' })
assert.equal(existing.tokens[0].canAdd, true)
assert.equal((await call('grants', { op: 'tokenCatalog', id: tokens[0].id })).repos.length, 1)
const input = { repository: repo.full_name, branch: 'main' }
const scan = await call('grants', { ...input, op: 'inspect' })
assert.equal(scan.root, 'apps/web')
assert.equal(scan.details[scan.root].manager, 'pnpm')
assert.equal(scan.apps.find((a) => a.folder === scan.root).framework, 'vite')
const source = { ...input, directory: scan.root, scanId: scan.scanId }
for (const directory of ['absent', 'apps/bad', 'apps/no', '../illegal']) {
  await call('project', { ...source, source: 'github', name: 'blocked', directory }, 400)
}
assert.deepEqual(actions, [])
const imported = await call('project', {
  ...source,
  source: 'github',
  name: 'web',
  buildCommand: 'pnpm build',
  environment: { DEMO: 'value' },
})
assert.ok(imported.linked)
assert.deepEqual(actions, ['project_new', 'settings', 'env_set'])
const blank = await call('project', { name: 'blank' })
await call('git', { op: 'connect', id: blank.id, ...source, directory: 'apps/docs' })
const { connections } = await call('git', { op: 'list' })
assert.equal(connections.length, 2)
const edit = { op: 'update', id: blank.id, revision: connections.find((c) => c.projectId === blank.id).revision, ...source }
assert.equal((await call('view', {})).buildsUnavailable, true)
assert.equal((await call('git', { op: 'deploy', id: blank.id, revision: edit.revision }, 400)).error, 'build_unavailable')
const upload = await spaceApi(
  new Request(origin + '/api/spaces', {
    method: 'POST',
    headers: {
      origin,
      host: '127.0.0.1:3041',
      cookie: 'orbit_local_space=' + cookie,
      'content-type': 'application/zip',
      'x-orbit-space': 'fixture',
      'x-orbit-project': blank.id,
    },
    body: 'unread',
  }),
)
assert.equal((await upload.json()).error, 'build_unavailable')
sha = 'b'.repeat(40)
assert.equal((await call('git', edit, 400)).error, 'conflict')
const fresh = await call('grants', { ...input, op: 'inspect' })
await call('git', { ...edit, scanId: fresh.scanId })
assert.deepEqual(actions, ['project_new', 'settings', 'env_set', 'project_new'])
console.log('Source import, link, preflight guards and change detection passed')

assert.equal((await call('deleteProject', { id: blank.id, confirm: 'web' }, 400)).error, 'invalid_request')
await call('deleteProject', { id: blank.id, confirm: 'blank' })
assert.equal(actions.at(-1), 'project_delete')
assert.equal((await call('git', { op: 'list' })).connections.length, 1)
assert.equal((await call('grants', { op: 'connections' })).tokens.length, 1)
console.log('Scoped removal preserves shared GitHub token and sibling app')
