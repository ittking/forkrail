import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'

// Run from web/ after a local build. Never contact an existing instance.
const probe = createServer()
probe.listen(0, '127.0.0.1')
await once(probe, 'listening')
const port = probe.address().port
await new Promise((resolve) => probe.close(resolve))
const origin = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, ['.output/server/index.mjs'], {
  env: {
    PATH: process.env.PATH,
    ORBIT_DATA: 'sample',
    ORBIT_SERVER: '1',
    ORBIT_PREVIEW_MAIL: '1',
    ORBIT_SPACES: '1',
    ORBIT_ADMIN_EMAIL: 'owner@example.test',
    NITRO_HOST: '127.0.0.1',
    NITRO_PORT: String(port),
  },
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
    await wait(75)
  }
  assert.equal(server.exitCode, null)
  async function call(action, data = {}, cookie = '') {
    const r = await fetch(origin + '/api/spaces', {
      method: 'POST',
      redirect: 'error',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...data }),
    })
    const body = await r.json()
    console.log(action, r.status, body.error ?? '')
    return { ...body, cookie: r.headers.get('set-cookie')?.split(';')[0] }
  }
  async function login(email) {
    const { previewCode: code } = await call('send', { email })
    assert.ok(code)
    return (await call('verify', { email, code })).cookie
  }
  const owner = await login('owner@example.test')
  const slug = 'test-new',
    domain = 'example.test',
    email = 'guest@example.test'
  const { id: spaceId } = await call('create', { slug, name: '新空间' }, owner)
  const dashboard = '/w/' + spaceId + '/dashboard'
  const legacy = await fetch(origin + '/w/' + slug + '/dashboard', {headers: {cookie: owner},redirect:'manual'})
  assert.equal(legacy.headers.get('location'), dashboard)
  const personalPath = '/w/' + (await call('view',{slug:'personal'},owner)).current.id + '/dashboard'
  const resourcesPath = '/w/' + (await call('view',{slug:'oopc'},owner)).current.id + '/resources'
  const gitLanding = await fetch(origin + '/settings/git', { headers: { cookie: owner }, redirect: 'manual' })
  assert.equal(gitLanding.status, 303)
  assert.equal(gitLanding.headers.get('location'), resourcesPath.replace('/resources', '/git'))
  await call('domain', { slug, domain }, owner)
  await call('verifyDomain', { slug, domain }, owner)
  await call('project', { slug, name: 'api' }, owner)
  assert.equal((await call('view', { slug }, owner)).projects[0].host, 'api.example.test')
  await call('invite', { slug, email, role: 'viewer' }, owner)
  const guest = await login(email)
  const { id } = (await call('view', { slug }, guest)).projects[0]
  const { token } = await call('access', { slug, op: 'issue', name: 'Loopback checks', write: false }, guest)
  assert.ok(token)
  async function machine(scope, body, mcp = false) {
    return fetch(origin + (mcp ? '/mcp' : '/api/v1') + '/workspaces/' + scope, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }
  assert.equal((await machine(slug, { action: 'view' })).status, 200)
  assert.equal((await machine(slug, { action: 'project', name: 'bad' })).status, 403)
  assert.equal((await machine('personal', { action: 'view' })).status, 401)
  const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }
  assert.equal((await machine('personal', rpc, true)).status, 401)
  const response = await (await machine(slug, rpc, true)).json()
  assert.equal(JSON.parse(response.result.content[0].text).projects[0].id, id)
  if (process.env.ORBIT_TEST_CLI) {
    async function cli(args, input = '', scope = slug) {
      const child = spawn(process.env.ORBIT_TEST_CLI, ['workspace', ...args], {
        env: { PATH: process.env.PATH, ORBIT_WORKSPACE: scope, ORBIT_WORKSPACE_ORIGIN: origin, ORBIT_WORKSPACE_TOKEN: token },
      })
      let output = ''
      child.stdout.on('data', (b) => {
        output += b
      })
      child.stderr.resume()
      child.stdin.end(input)
      const [code] = await once(child, 'close')
      return { code, output }
    }
    const list = await cli(['projects'])
    assert.equal(list.code, 0)
    assert.ok(list.output.includes(id))
    assert.equal((await cli(['projects'], '', 'personal')).code !== 0, true)
    const relay = await cli(['mcp'], JSON.stringify(rpc) + '\n')
    assert.equal(relay.code, 0)
    assert.equal(JSON.parse(JSON.parse(relay.output).result.content[0].text).projects[0].id, id)
    console.log('CLI and MCP stdio checks passed')
  }
  for (const [action, op] of Object.entries({
    notices: 'list',
    account: 'view',
    analytics: 'read',
    git: 'list',
    releases: 'list',
    storage: 'list',
    config: 'list',
    automation: 'schedules',
    network: 'read',
    insights: 'overview',
    hosts: 'list',
  })) {
    const res = await call(action, { slug, op, id }, guest)
    assert.ok(!res.error)
  }
  const archive = Buffer.from(
    'UEsDBBQAAAAAACqVIV71HWIIDQAAAA0AAAAKAAAAaW5kZXguaHRtbE9yYml0IHByZXZpZXdQSwECFAMUAAAAAAAqlSFe9R1iCA0AAAANAAAACgAAAAAAAAAAAAAAgAEAAAAAaW5kZXguaHRtbFBLBQYAAAAAAQABADgAAAA1AAAAAAA=',
    'base64',
  )
  async function upload(cookie) {
    return fetch(origin + '/api/spaces', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/zip', 'x-orbit-space': slug, 'x-orbit-project': id },
      body: archive,
    })
  }
  assert.equal((await upload(guest)).status, 403)
  const result = await upload(owner)
  assert.equal(result.status, 200)
  const deployment = (await result.json()).id
  assert.equal((await call('releases', { op: 'detail', slug, id, deployment }, guest)).id, deployment)
  const other = (await call('view', { slug: 'personal' }, owner)).projects[0]
  assert.equal((await call('releases', { op: 'detail', slug: 'personal', id: other.id, deployment }, owner)).error, 'not_found')
  for (const path of ['/infrastructure', '/settings/backups', personalPath, resourcesPath]) {
    const r = await fetch(origin + path, { headers: { cookie: owner }, redirect: 'manual' })
    console.log(path, r.status)
    assert.equal(r.status, 200)
  }
  const oldProviders = await fetch(origin + '/settings/integrations', { headers: { cookie: owner }, redirect: 'manual' })
  assert.equal(oldProviders.status, 303)
  assert.equal(oldProviders.headers.get('location'), '/settings/deployments')
  for (const url of [dashboard, '/settings', '/settings/integrations', '/?instance=1', '/infrastructure', '/api/v1/projects', personalPath, resourcesPath]) {
    const r = await fetch(origin + url, { headers: { cookie: guest }, redirect: 'manual' })
    console.log(url, r.status)
    assert.equal(r.status, url === dashboard ? 200 : 404)
  }
  const roster = await call('view', { slug }, owner)
  const member = roster.members.find((m) => m.email === email)
  await call('remove', { slug, id: member.id }, owner)
  assert.equal((await call('view', { slug }, guest)).error, 'forbidden')
  assert.equal((await fetch(origin + dashboard, { headers: { cookie: guest }, redirect: 'manual' })).status, 404)
  assert.equal((await machine(slug, { action: 'view' })).status, 401)
  assert.equal((await machine(slug, rpc, true)).status, 401)
  console.log('Workspace isolation checks passed')
} finally {
  server.kill()
}
