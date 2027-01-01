// Run by crates/control/tests/workspaces.rs with a temporary SQLite store and no sample code.
import assert from 'node:assert/strict'
import { spaceMachine, spaceView } from '../src/server/space-api.ts'
import { accessKeys } from '../src/server/space-access.ts'
import { loginEmail, createSpace, changeSpace } from '../src/server/space-directory.ts'
assert.equal(process.env.ORBIT_DATA, undefined)
assert.match(process.env.AWS_ENDPOINT_URL, /^http:\/\/127\.0\.0\.1:\d+$/)
const owner = await loginEmail('admin@example.test')
const slug = 'one'
const issue = (view, write) => accessKeys(view, { op: 'issue', name: 'Local tests', write })
function call(slug, token, data, mcp = false) {
  const path = (mcp ? '/mcp/' : '/api/v1/') + 'workspaces/' + slug
  return spaceMachine(
    new Request('https://console.example.test' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(data),
    }),
    slug,
    mcp,
  )
}
const rpc = (name, args = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
async function setup(slug) {
  await createSpace(owner.id, slug, slug)
  const { token } = await issue(await spaceView(owner.id, slug), true)
  const response = await call(slug, token, { action: 'project', name: 'api' })
  assert.equal(response.status, 200)
  const project = await response.json()
  return { token, project }
}
const a = await setup(slug),
  b = await setup('two')
assert.notEqual(a.project.id, b.project.id)
assert.equal((await call('two', a.token, { action: 'view' })).status, 401)
assert.equal((await call(slug, a.token, { action: 'config', op: 'list', id: b.project.id })).status, 404)
assert.equal((await call(slug, a.token, { action: 'invite', role: 'owner', email: 'user@example.test' })).status, 403)
const mcp = await (await call(slug, a.token, rpc('list_projects'), true)).json()
assert.equal(JSON.parse(mcp.result.content[0].text).projects[0].id, a.project.id)
assert.equal((await call('two', a.token, rpc('list_projects'), true)).status, 401)
const other = await (await call(slug, a.token, rpc('get_metrics', { id: b.project.id }), true)).json()
assert.equal(other.error.code, -32602)
const who = 'user@example.test'
await changeSpace(owner.id, slug, 'invite', { email: who, role: 'developer' })
const dev = await loginEmail(who)
const view = await spaceView(dev.id, slug)
const read = await issue(view, false)
const { repositoryGrants } = await import('../src/server/space-grants.ts')
const admin = await spaceView(owner.id, slug)
process.env.ORBIT_WORKSPACE_GIT = '1'
const grant = { op: 'allow', repository: 'example/fixture', repositoryId: 123, installationId: 456 }
// Exercise the OAuth boundaries against the real local store without contacting GitHub.
process.env.ORBIT_GITHUB_APP = JSON.stringify({
  id: 1,
  slug: 'test',
  client_id: 'test',
  callbacks: ['https://console.example.test/auth/github/callback'],
})
process.env.ORBIT_GITHUB_CLIENT_SECRET = 'test'
const { finishWorkspaceGit } = await import('../src/server/space-grants.ts')
const loginId = 'fixture-login'
const otherSpace = await spaceView(owner.id, 'two')
await assert.rejects(repositoryGrants(admin, grant, loginId), /forbidden/)
await assert.rejects(repositoryGrants(view, { op: 'start' }, loginId), /forbidden/)
const manager = { ...admin, user: { ...admin.user, admin: false } }
const started = await repositoryGrants(manager, { op: 'start' }, loginId)
const state = new URL(started.url).searchParams.get('state')
const req = new Request('https://console.example.test/auth/github/callback?code=test&state=' + state)
const active = { userId: owner.id, loginId }
assert.equal((await finishWorkspaceGit(req, { ...active, loginId: 'wrong' })).status, 403)
const savedFetch = globalThis.fetch
globalThis.fetch = async (url, options) => {
  const path = new URL(url).pathname
  if (path === '/login/oauth/access_token') return Response.json({ access_token: 'temporary' })
  if (path === '/user/installations')
    return Response.json({
      installations: [
        { id: 11, app_id: 1 },
        { id: 22, app_id: 1 },
      ],
    })
  if (path.startsWith('/user/installations/')) {
    const n = Number(path.split('/')[3])
    return Response.json({
      repositories: [
        { id: n, full_name: 'org' + n + '/api', permissions: { admin: true } },
        { id: n + 1, full_name: 'org' + n + '/not-admin', permissions: { admin: false } },
      ],
    })
  }
  throw Error('unexpected request')
}
try {
  const result = await finishWorkspaceGit(req, active)
  assert.equal(result.headers.get('location'), '/w/' + admin.current.id + '/git?github=choose')
  assert.equal((await finishWorkspaceGit(req, active)).status, 403)
} finally {
  globalThis.fetch = savedFetch
}
const select = (space, repositoryId, session = loginId) => repositoryGrants(space, { op: 'select', repositoryId }, session)
await assert.rejects(select(otherSpace, 11), /forbidden/)
await assert.rejects(select(admin, 11, 'wrong'), /forbidden/)
await assert.rejects(select(admin, 12), /forbidden/)
await select(manager, 11)
await select(admin, 22)
const connected = await repositoryGrants(admin, { op: 'connections' }, loginId)
assert.deepEqual(
  connected.grants
    .filter((r) => r.enabled)
    .map((r) => r.installationId)
    .sort(),
  [11, 22],
)
assert.equal(JSON.stringify(connected).includes('temporary'), false)
const [row] = await repositoryGrants(manager, { op: 'list' }, loginId)
assert.equal(row.enabled, true)
await repositoryGrants(manager, { ...row, op: 'disable' }, loginId)
assert.equal((await repositoryGrants(manager, { op: 'list' }, loginId))[0].enabled, false)
assert.deepEqual(await repositoryGrants(otherSpace, { op: 'list' }, loginId), [])
delete process.env.ORBIT_WORKSPACE_GIT
for (const action of ['account', 'access', 'grants', 'verify', 'send', 'invite']) {
  assert.equal((await call(slug, a.token, { action })).status, 403)
}

assert.equal((await call(slug, read.token, { action: 'project', name: 'bad' })).status, 403)
const keys = await accessKeys(view, { op: 'list' })
await accessKeys(view, { op: 'revoke', id: keys[0].id })
assert.equal((await call(slug, read.token, { action: 'view' })).status, 401)
const { token } = await issue(view, true)
const id = view.members.find((m) => m.email === who).id
await changeSpace(owner.id, slug, 'role', { id, role: 'viewer' })
assert.equal((await call(slug, token, { action: 'view' })).status, 401)
await changeSpace(owner.id, slug, 'role', { id, role: 'developer' })
assert.equal((await call(slug, token, { action: 'view' })).status, 401)
await changeSpace(owner.id, slug, 'remove', { id })
await changeSpace(owner.id, slug, 'invite', { email: who, role: 'developer' })
await loginEmail(who)
assert.equal((await call(slug, token, rpc('list_projects'), true)).status, 401)
console.log('SQLite store: role, token, project, API and MCP isolation passed')

// Optional full path: compiled CLI -> compiled dashboard -> orbit-local -> temp SQLite.
if (process.env.ORBIT_TEST_HTTP === '1') {
  const { spawn } = await import('node:child_process')
  const { once } = await import('node:events')
  const { createServer } = await import('node:net')
  const { setTimeout: pause } = await import('node:timers/promises')
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  const server = spawn(process.execPath, ['.output/server/index.mjs'], {
    env: { ...process.env, NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port) },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  try {
    for (let i = 0; i < 100; i++) {
      assert.equal(server.exitCode, null)
      if (
        await fetch(origin + '/sign-in', { redirect: 'manual' })
          .then((r) => r.ok)
          .catch(() => false)
      )
        break
      await pause(75)
    }
    assert.equal(server.exitCode, null)
    async function run(space, args, input = '') {
      const command = spawn('../target/debug/orbit', ['workspace', ...args], {
        env: { PATH: process.env.PATH, ORBIT_WORKSPACE: space, ORBIT_WORKSPACE_ORIGIN: origin, ORBIT_WORKSPACE_TOKEN: a.token },
      })
      let stdout = ''
      command.stdout.on('data', (chunk) => {
        stdout += chunk
      })
      command.stderr.resume()
      command.stdin.end(input)
      const [code] = await once(command, 'close')
      return { stdout, code }
    }
    async function invoke(space, { project, token }, op, params = {}, expected = 200) {
      const response = await fetch(origin + '/api/v1/workspaces/' + space, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'config', op, id: project.id, ...params }),
        redirect: 'error',
      })
      assert.equal(response.status, expected, op + ' ' + response.status)
      return response.json()
    }
    await invoke('one', a, 'runtime', {
      install_command: '',
      build_command: '',
      output_directory: 'out',
      memory_mb: 512,
      copies: 1,
      max_duration_s: 15,
    })
    assert.equal((await invoke('one', a, 'list')).settings.memory_mb, 512)
    assert.notEqual((await invoke('two', b, 'list')).settings.output_directory, 'out')
    const variable = { key: 'TEST_FLAG', target: 'development' }
    await invoke('one', a, 'set', { ...variable, value: 'fixture-only' })
    const cfg = await invoke('one', a, 'list')
    assert.equal(cfg.variables[0].key, variable.key)
    assert.ok(!JSON.stringify(cfg).includes('fixture-only'))
    assert.deepEqual((await invoke('two', b, 'list')).variables, [])
    await invoke('one', a, 'remove', variable)
    assert.deepEqual((await invoke('one', a, 'list')).variables, [])
    const store = await invoke('one', a, 'create', { action: 'storage', name: 'demo', kind: 'edge-config', setting: 'json' })
    assert.match(store.id, /^st-/)
    const scope = { action: 'storage', resource: store.id }
    await invoke('one', a, 'set_item', { ...scope, revision: store.revision, entry: 'blue', value: 'true' })
    assert.equal((await invoke('one', a, 'detail', scope)).entries[0].value, 'true')
    await invoke('two', b, 'detail', scope, 404)
    await invoke('two', b, 'set_item', { ...scope, revision: store.revision + 1, entry: 'blue', value: 'false' }, 404)
    assert.equal((await invoke('one', a, 'detail', scope)).entries[0].value, 'true')
    const list = await run('one', ['projects'])
    assert.equal(list.code, 0)
    assert.ok(list.stdout.includes(a.project.id) && !list.stdout.includes(b.project.id))
    assert.notEqual((await run('two', ['projects'])).code, 0)
    const { stdout } = await run('one', ['mcp'], JSON.stringify(rpc('list_projects')) + '\n')
    assert.equal(JSON.parse(JSON.parse(stdout).result.content[0].text).projects[0].id, a.project.id)
    const keys = await accessKeys(await spaceView(owner.id, slug), { op: 'list' })
    await accessKeys(await spaceView(owner.id, slug), { op: 'revoke', id: keys[0].id })
    assert.notEqual((await run('one', ['projects'])).code, 0)
    console.log('CLI + MCP stdio + HTTP + native SQLite passed, including revoked credential')
  } finally {
    server.kill()
  }
}
