import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SpaceView } from '../src/lib/spaces.ts'

Object.assign(process.env, {
  ORBIT_DATA: 'sample',
  ORBIT_PREVIEW_MAIL: '1',
  ORBIT_SPACES: '1',
  ORBIT_ADMIN_EMAIL: 'owner@example.test',
})
const { spaceApi } = await import('../src/server/space-api.ts')
const host = '127.0.0.1:3141'
const base = 'http://' + host
function call(action: string, data = {}, cookie = '', origin = base) {
  return spaceApi(
    new Request(base + '/api/spaces', {
      method: 'POST',
      headers: { host, origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...data }),
    }),
  )
}
async function login(email: string) {
  const { previewCode: code } = await (await call('send', { email })).json()
  assert.ok(code)
  const result = await call('verify', { email, code, next: '//external.test' })
  assert.equal(result.status, 200)
  assert.match((await result.json()).next, /^\/w\//)
  assert.equal((await call('verify', { email, code })).status, 400)
  return result.headers.get('set-cookie')!.split(';')[0]
}

test('verified sessions scope same-name projects and immediately respect revocation', async () => {
  assert.equal((await call('view')).status, 401)
  assert.equal((await call('send', {}, '', 'https://external.test')).status, 403)
  const admin = await login('owner@example.test')
  const slug = 'oopc'
  const email = 'collab@example.test'
  const view = async (slug: string, cookie = admin): Promise<SpaceView> => (await call('view', { slug }, cookie)).json()
  const personal = (await view('personal')).projects.find((p) => p.name === 'api')!
  const company = (await view(slug)).projects.find((p) => p.name === 'api')!
  const restored = await (await call('view', { restore: true }, admin)).json()
  assert.equal(restored.current.slug, slug)
  assert.ok(restored.projects.every((p: {id:string})=>p.id!==personal.id))
  assert.notEqual(company.id, personal.id)
  assert.notEqual(company.host, personal.host)
  assert.equal((await call('invite', { slug, email, role: 'viewer' }, admin)).status, 200)
  const guest = await login(email)
  const member = await view(slug, guest)
  assert.deepEqual(
    member.spaces.map((s) => s.slug),
    [slug],
  )
  assert.equal((await call('view', { slug: 'personal' }, guest)).status, 403)
  assert.equal((await call('deployments', { slug, id: personal.id }, guest)).status, 404)
  assert.equal((await call('project', { slug, name: 'restricted' }, guest)).status, 403)
  const id = (await view(slug)).members.find((m) => m.email === email)!.id
  assert.equal((await call('role', { slug, id, role: 'developer' }, admin)).status, 200)
  assert.equal((await call('project', { slug, name: 'allowed' }, guest)).status, 200)
  assert.equal((await call('remove', { slug, id }, admin)).status, 200)
  assert.equal((await call('view', { slug }, guest)).status, 403)
})

test('sample domains are scoped, reserved and never require changes to public DNS', async () => {
  const email = 'domain-owner@example.test'
  process.env.ORBIT_REGISTRATION = 'open'
  process.env.ORBIT_SPACE_CREATE = 'open'
  try {
    const { previewCode: code } = await (await call('send', { email })).json()
    const result = await call('verify', { email, code })
    const cookie = result.headers.get('set-cookie')!.split(';')[0]
    const run = async (action: string, slug: string, domain = '') => (await call(action, { slug, name: 'api', domain }, cookie)).json()
    const slug = 'domain-one'
    const other = 'domain-two'
    await run('create', slug)
    await run('create', other)
    await run('project', slug)
    await run('project', other)
    assert.equal((await run('domain', slug, 'apps.oopc.cc')).error, 'reserved_domain')
    assert.equal((await run('domain', slug, 'company.test')).record, '_orbit.company.test')
    assert.equal((await run('view', slug)).pendingDomain.record, '_orbit.company.test')
    assert.equal((await run('view', other)).pendingDomain, undefined)
    await run('verifyDomain', slug)
    assert.equal((await run('view', slug)).projects[0].host, 'api.company.test')
    assert.equal((await run('domain', other, 'dev.company.test')).error, 'domain_taken')
    assert.equal((await run('view', other)).projects[0].host, 'api-domain-two.apps.oopc.cc')
    await run('domain', slug)
    assert.equal((await run('view', slug)).projects[0].host, 'api-domain-one.apps.oopc.cc')
  } finally {
    delete process.env.ORBIT_REGISTRATION
    delete process.env.ORBIT_SPACE_CREATE
  }
})

test('every console module rejects a foreign project even when the account owns both workspaces', async () => {
  const slug = 'isolated'
  const second = 'isolated-two'
  process.env.ORBIT_REGISTRATION = 'open'
  process.env.ORBIT_SPACE_CREATE = 'open'
  try {
    const email = 'test-console@example.test'
    const { previewCode: code } = await (await call('send', { email })).json()
    const owner = (await call('verify', { email, code })).headers.get('set-cookie')!.split(';')[0]
    async function create(slug: string) {
      assert.equal((await call('create', { slug, name: slug }, owner)).status, 200)
      return (await (await call('project', { slug, name: 'api' }, owner)).json()).id
    }
    const id = await create(slug),
      other = await create(second)
    assert.ok(id && other && other !== id)
    for (const action of [
      'git',
      'analytics',
      'hosts',
      'config',
      'insights',
      'releases',
      'network',
      'automation',
      'storage',
      'deployments',
      'deleteProject',
    ]) {
      assert.equal((await call(action, { slug, id: other, op: 'list', role: 'owner', userId: email }, owner)).status, 404, action)
    }
    const profile = await (await call('account', { slug, op: 'view' }, owner)).json()
    assert.equal(profile.sessions.length, 1)
    assert.equal(profile.sessions[0].current, true)
    assert.doesNotMatch(JSON.stringify(profile), /workspace-session|sessionPk|[a-f0-9]{64}/)
    for (const [action, op] of Object.entries({
      git: 'list',
      analytics: 'read',
      config: 'list',
      network: 'read',
      releases: 'list',
      storage: 'list',
      automation: 'schedules',
      hosts: 'list',
      insights: 'logs',
    })) {
      const r = await call(action, { slug, id, op }, owner)
      assert.equal(r.status, 200, action)
      assert.equal((await r.text()).includes(other), false, action)
    }
    const config = (op: string, data = {}) => call('config', { slug, id, op, ...data }, owner)
    const variable = { key: 'LOCAL_SAMPLE', target: 'production', value: 'do-not-return' }
    assert.equal((await config('set', variable)).status, 200)
    const result = await (await config('list')).json()
    assert.equal(result.variables.length, 1)
    const events = await (await call('activity', { slug }, owner)).json()
    assert.ok(events.some((event: { action: string }) => event.action === 'config'))
    assert.equal(JSON.stringify(events).includes(variable.value), false)
    const unrelated = await (await call('activity', { slug: second }, owner)).json()
    assert.equal(
      unrelated.some((event: { action: string }) => event.action === 'config'),
      false,
    )
    assert.equal(JSON.stringify(result).includes(variable.value), false)
    assert.deepEqual((await (await config('list', { slug: second, id: other })).json()).variables, [])
    assert.equal((await config('set', { ...variable, key: 'ORBIT_SERVER' })).status, 400)
    const response = await call('insights', { slug, op: 'overview' }, owner)
    assert.equal(response.status, 200)
    const metrics = await response.json()
    assert.deepEqual(
      metrics.projects.map((p: { id: string }) => p.id),
      [id],
    )
    assert.equal(JSON.stringify(metrics).includes(other), false)
    const invite = 'read-console@example.test'
    assert.equal((await call('invite', { slug, email: invite, role: 'viewer' }, owner)).status, 200)
    const guest = await login(invite)
    assert.equal((await call('config', { slug, id, op: 'set', ...variable, role: 'owner' }, guest)).status, 403)
    assert.equal((await call('config', { slug: second, id: other, op: 'list' }, guest)).status, 403)
    assert.equal((await config('remove', variable)).status, 200)
    assert.equal((await config('list').then((r) => r.json())).variables.length, 0)
  } finally {
    delete process.env.ORBIT_REGISTRATION
    delete process.env.ORBIT_SPACE_CREATE
  }
})

test('generated workspace URLs stay stable across renames and cannot select another membership', async () => {
  process.env.ORBIT_REGISTRATION='open'
  process.env.ORBIT_SPACE_CREATE='open'
  const email='generated@example.test'
  const {previewCode:code}=await (await call('send',{email})).json()
  const admin=(await call('verify',{email,code})).headers.get('set-cookie')!.split(';')[0]
  const create = async () => (await call('create',{name:'同名空间'},admin)).json()
  const a = await create(), b = await create()
  assert.match(a.id, /^[a-f0-9-]{36}$/)
  assert.notEqual(a.id,b.id)
  assert.notEqual(a.slug,b.slug)
  const read = async () => (await call('view',{spaceId:a.id},admin)).json()
  assert.equal((await read()).current.id,a.id)
  assert.equal((await call('rename',{slug:a.slug,name:'改名后'},admin)).status,200)
  assert.equal((await read()).current.name,'改名后')
  const {home} = await import('../src/server/space-api.ts')
  assert.equal(await home((await read()).user.id,a.slug),'/w/'+a.id+'/dashboard')
  assert.equal((await call('view',{slug:b.slug,spaceId:a.id},admin)).status,403)
  assert.equal((await call('view',{spaceId:'invalid'},admin)).status,403)
})

test('workspace avatars are accepted by the API and removed without loosening other request limits', async () => {
  process.env.ORBIT_REGISTRATION = 'open'
  process.env.ORBIT_SPACE_CREATE = 'open'
  try {
    const email = 'avatar-api@example.test'
    const { previewCode: code } = await (await call('send', { email })).json()
    const cookie = (await call('verify', { email, code })).headers.get('set-cookie')!.split(';')[0]
    const bytes = Buffer.alloc(64 * 1024)
    bytes.write('RIFF', 0, 'ascii')
    bytes.writeUInt32LE(bytes.length - 8, 4)
    bytes.write('WEBP', 8, 'ascii')
    const avatar = 'data:image/webp;base64,' + bytes.toString('base64')
    const created = await call('create', { name: 'Avatar API', avatar }, cookie)
    assert.equal(created.status, 200)
    const { slug } = await created.json()
    const read = async () => (await call('view', { slug }, cookie)).json()
    assert.equal((await read()).current.avatar, avatar)
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2ZQAAAABJRU5ErkJggg=='
    assert.equal((await call('avatar', { slug, avatar: png }, cookie)).status, 200)
    assert.equal((await read()).current.avatar, png)
    assert.equal((await call('avatar', { slug, avatar: null }, cookie)).status, 200)
    assert.equal((await read()).current.avatar, null)
    const wrongType = await call('avatar', { slug, avatar: 'data:image/png;base64,' + bytes.toString('base64') }, cookie)
    assert.equal(wrongType.status, 400)
    assert.equal((await wrongType.json()).error, 'invalid_avatar')
    assert.equal((await call('rename', { slug, name: 'x'.repeat(9000) }, cookie)).status, 400)
  } finally {
    delete process.env.ORBIT_REGISTRATION
    delete process.env.ORBIT_SPACE_CREATE
  }
})

test('creating an app can provision separate production and preview PostgreSQL resources', async () => {
  process.env.ORBIT_REGISTRATION = 'open'
  process.env.ORBIT_SPACE_CREATE = 'open'
  try {
    const email = 'postgres-create@example.test'
    const { previewCode: code } = await (await call('send', { email })).json()
    const owner = (await call('verify', { email, code })).headers.get('set-cookie')!.split(';')[0]
    const { slug } = await (await call('create', { name: 'Database Space' }, owner)).json()
    const created = await (await call('project', { slug, name: 'shop', database: true }, owner)).json()
    assert.deepEqual(
      created.databases.map((database: { environment: string; name: string }) => [database.environment, database.name]),
      [
        ['production', 'production'],
        ['preview', 'preview'],
      ],
    )
    assert.equal(new Set(created.databases.map((database: { id: string }) => database.id)).size, 2)
    const resources = await (await call('storage', { slug, id: created.id, op: 'list' }, owner)).json()
    assert.deepEqual(
      resources.resources
        .map((resource: { name: string; setting: string; kind: string; projectId: string }) => [
          resource.name,
          resource.setting,
          resource.kind,
          resource.projectId,
        ])
        .sort(),
      [
        ['preview', 'postgres', 'database', created.id],
        ['production', 'postgres', 'database', created.id],
      ],
    )

    const member = 'postgres-developer@example.test'
    assert.equal((await call('invite', { slug, email: member, role: 'developer' }, owner)).status, 200)
    const { previewCode: memberCode } = await (await call('send', { email: member })).json()
    const developer = (await call('verify', { email: member, code: memberCode })).headers.get('set-cookie')!.split(';')[0]
    assert.equal((await call('project', { slug, name: 'blocked', database: true }, developer)).status, 403)
    assert.equal((await call('project', { slug, name: 'invalid', database: 'yes' }, owner)).status, 400)
  } finally {
    delete process.env.ORBIT_REGISTRATION
    delete process.env.ORBIT_SPACE_CREATE
  }
})
