import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { after, beforeEach, test } from 'node:test'
import { next, row, rows, seed, under } from './memory-table.ts'
import { changeSpace, createSpace, directory, loginEmail } from '../src/server/space-directory.ts'
import { handleNetwork } from '../src/server/space-network.ts'
import type { SpaceView } from '../src/lib/spaces.ts'

const localId = 'prj-' + 'a'.repeat(32)
const secondId = 'prj-' + 'b'.repeat(32)
const remoteId = 'prj-' + 'c'.repeat(32)
const ownerEmail = 'owner@example.test'
const request = (view: SpaceView, data: Record<string, unknown> = {}) => handleNetwork(view, { op: 'read', id: localId, ...data })

const runtime = globalThis as typeof globalThis & {
  orbitNetworkControl?: (request: Record<string, unknown>, actor: string, via: string, role: string) => unknown
}
// Fail closed if the test ever bypasses the module replacement.
const nativeSend = LambdaClient.prototype.send
LambdaClient.prototype.send = (() => assert.fail('Live VPS transport is forbidden in this test')) as never
const hook = registerHooks({
  resolve(specifier, context, resolveNext) {
    if (specifier === './control.ts' && context.parentURL?.endsWith('/server/space-network.ts')) {
      return {
        url:
          'data:text/javascript,' + encodeURIComponent('export async function control(...args) { return globalThis.orbitNetworkControl(...args) }'),
        shortCircuit: true,
      }
    }
    return resolveNext(specifier, context)
  },
})
after(() => {
  hook.deregister()
  LambdaClient.prototype.send = nativeSend
  delete runtime.orbitNetworkControl
})

beforeEach(() => {
  runtime.orbitNetworkControl = () => assert.fail('Unexpected VPS control call')
  rows.clear()
  next.fail = next.transaction = null
  process.env.ORBIT_DATA = 'sample'
  process.env.ORBIT_SPACES = '1'
  delete process.env.ORBIT_REGISTRATION
  delete process.env.ORBIT_SPACE_CREATE
})

async function viewFor(uid: string, slug = 'main'): Promise<SpaceView> {
  const base = await directory(uid, slug)
  return { ...base, projects: [], appsDomain: 'apps.example.test' }
}

async function workspaces() {
  const user = await loginEmail(ownerEmail)
  await createSpace(user.id, 'Main', 'main')
  await createSpace(user.id, 'Other', 'other')
  const mine = await viewFor(user.id)
  const other = await viewFor(user.id, 'other')
  for (const [view, id, name] of [
    [mine, localId, 'one'],
    [mine, secondId, 'two'],
    [other, remoteId, 'one'],
  ] as const) {
    seed({ pk: 'workspace-projects#' + view.current!.id, sk: 'project#' + name, id, name, created: 1 })
  }
  return { user, mine, other }
}

test('preview edits cover all sections and stay isolated between projects and workspaces', async () => {
  const { mine, other } = await workspaces()
  const workspaceRead = await request(mine, { id: undefined })
  assert.equal(workspaceRead.mode, 'preview')
  assert.equal(workspaceRead.settings, null)
  const writes = [
    { op: 'cdn', enabled: true },
    { op: 'cache', enabled: true },
    { op: 'purge', path: '/asset.css' },
    { op: 'add', kind: 'firewall', path: '/private', value: 'block' },
    { op: 'add', kind: 'redirects', path: '/old', value: 'https://example.test/new' },
    { op: 'add', kind: 'routing', path: '/home', value: '/index.html' },
  ]
  for (const [version, params] of writes.entries()) assert.equal((await request(mine, { ...params, version })).settings?.version, version + 1)
  const result = (await request(mine)).settings!
  assert.equal(result.cdn, true)
  assert.equal(result.cache, true)
  assert.equal(result.purged?.path, '/asset.css')
  assert.equal(result.firewall[0].value, 'block')
  assert.equal(result.redirects[0].value, 'https://example.test/new')
  assert.equal(result.routing[0].value, '/index.html')
  assert.equal((await request(mine, { op: 'remove', kind: 'routing', rule: result.routing[0].id, version: 6 })).settings?.routing.length, 0)
  assert.equal((await request(mine, { id: secondId })).settings?.version, 0)
  assert.equal((await request(other, { id: remoteId })).settings?.version, 0)
  await assert.rejects(request(mine, { id: remoteId, slug: other.current!.slug }), { message: 'not_found' })
  await assert.rejects(request({ ...mine, current: { ...mine.current!, id: other.current!.id } }, { id: remoteId }), { message: 'forbidden' })
  await assert.rejects(request(mine, { id: remoteId, op: 'cdn', enabled: true, version: 0 }), { message: 'not_found' })
})

test('permissions are enforced even with a stale or elevated view', async () => {
  const { user } = await workspaces()
  await changeSpace(user.id, 'main', 'invite', { email: 'viewer@example.test', role: 'viewer' })
  await changeSpace(user.id, 'main', 'invite', { email: 'developer@example.test', role: 'developer' })
  const viewer = await viewFor((await loginEmail('viewer@example.test')).id)
  const developer = await viewFor((await loginEmail('developer@example.test')).id)
  assert.equal((await request(viewer)).access.content, false)
  await assert.rejects(request(viewer, { op: 'cache', version: 0, enabled: true }), { message: 'forbidden' })
  await assert.rejects(request({ ...viewer, current: { ...viewer.current!, role: 'owner' } }, { op: 'cache', version: 0, enabled: true }), {
    message: 'forbidden',
  })
  assert.equal((await request(developer, { op: 'cache', version: 0, enabled: true })).settings?.cache, true)
  await assert.rejects(request(developer, { op: 'cdn', version: 1, enabled: true }), { message: 'forbidden' })
  await assert.rejects(request(developer, { op: 'add', version: 1, kind: 'firewall', path: '/x', value: 'block' }), { message: 'forbidden' })
})

test('transactions guard stale writes, project replacement, and role revocation', async () => {
  const { mine, user } = await workspaces()
  const params = { op: 'cache', version: 0, enabled: true }
  assert.equal((await request(mine, params)).settings?.version, 1)
  await assert.rejects(request(mine, params), { message: 'conflict' })

  const pk = 'workspace-projects#' + mine.current!.id
  const project = row(pk, 'project#one')!
  next.transaction = () => seed({ ...project, pk, sk: 'project#one', id: remoteId })
  await assert.rejects(request(mine, { ...params, version: 1 }), { message: 'not_found' })
  seed({ ...project, pk, sk: 'project#one' })

  const account = (await viewFor(user.id)).members.find((m) => m.email === ownerEmail)!
  const memberPk = 'spaces-space#main'
  const memberSk = 'member#' + account.id
  const member = row(memberPk, memberSk)!
  next.transaction = () => seed({ ...member, pk: memberPk, sk: memberSk, role: 'viewer' })
  await assert.rejects(request(mine, { ...params, version: 1 }), { message: 'forbidden' })
  assert.equal(under('workspace-network#')[0].version, 1)
})

test('malformed inputs and storage failures do not leak details; unsupported live toggles stay disabled', async () => {
  const { mine } = await workspaces()
  for (const body of [
    { op: 'unknown' },
    { id: 'one' },
    { op: 'purge', version: 0, path: '//example.test' },
    { op: 'add', version: 0, kind: 'redirects', path: '/a', value: 'https://user:secret@example.test/a' },
    { op: 'add', version: 0, kind: 'routing', path: '/a', value: 'https://example.test/' },
  ])
    await assert.rejects(request(mine, body), { message: 'invalid_request' })
  next.fail = 'private database diagnostic'
  await assert.rejects(request(mine), { message: 'unavailable' })
  next.fail = null

  delete process.env.ORBIT_DATA
  assert.equal((await request(mine, { id: undefined })).mode, 'live')
  await assert.rejects(request(mine, { op: 'cache', version: 0, enabled: true }), { message: 'unavailable' })
  assert.equal(under('workspace-network#').length, 0)
})

test('real VPS requests use the resolved project, authenticated UID and scoped control actions', async () => {
  const { mine, user } = await workspaces()
  delete process.env.ORBIT_DATA
  const writes: Record<string, unknown>[] = []
  let staging: string | null = null
  runtime.orbitNetworkControl = (req, actor, via, role) => {
    assert.equal(req.project, localId)
    assert.equal(actor, 'workspace:' + user.id)
    assert.equal(via, 'dashboard')
    if (role === 'member') {
      writes.push(req)
      if (req.action === 'routes' && req.op === 'add') staging = 'v_draft'
      if (req.op === 'publish') staging = null
      return { ok: true, result: {} }
    }
    assert.equal(role, 'viewer')
    const result =
      req.action === 'firewall'
        ? { project: localId, version: null, staging: null, config: { rules: [], firewallEnabled: true, credential: 'hidden' } }
        : req.action === 'routes'
          ? { version: staging, staging, rules: [] }
          : req.action === 'redirects'
            ? { version: null, staging: null, total: 0, redirects: [] }
            : { project: localId, purges: [{ op: 'invalidate', at_ms: 5, tags: ['_N_T_/index'], by: 'hidden' }] }
    return { ok: true, result }
  }
  const initial = await request(mine)
  assert.equal(initial.mode, 'live')
  assert.equal(initial.settings?.cdn, null)
  assert.equal(initial.settings?.cache, null)
  assert.equal(initial.settings?.purged?.path, '/index')
  assert.equal(JSON.stringify(initial).includes('hidden'), false)
  await assert.rejects(request(mine, { id: remoteId, op: 'purge', path: '/' }), { message: 'not_found' })
  await assert.rejects(request(mine, { op: 'purge', path: '/a,b' }), { message: 'invalid_request' })
  await assert.rejects(request(mine, { op: 'cdn_purge' }), { message: 'invalid_request' })
  assert.equal(writes.length, 0)
  const changed = await request(mine, {
    op: 'add',
    kind: 'routing',
    version: null,
    path: '/from',
    value: '/to',
    project: remoteId,
    actor: 'forged',
    role: 'owner',
  })
  assert.equal(changed.sections?.routing.staging, 'v_draft')
  assert.equal(writes.length, 1)
  await assert.rejects(request(mine, { op: 'publish', kind: 'routing', version: 'v_outdated' }), { message: 'conflict' })
  await request(mine, { op: 'publish', kind: 'routing', version: 'v_draft' })
  await request(mine, { op: 'add', kind: 'firewall', version: null, path: '/private', value: 'block' })
  await request(mine, { op: 'add', kind: 'redirects', version: null, path: '/old', value: '/new' })
  await request(mine, { op: 'purge', path: '/assets/' })
  await request(mine, { op: 'cdn_purge', confirm: true })
  assert.deepEqual(writes, [
    {
      action: 'routes',
      project: localId,
      op: 'add',
      rule: { name: '/from', enabled: true, srcSyntax: 'equals', route: { src: '/from', dest: '/to', caseSensitive: true } },
    },
    { action: 'routes', project: localId, op: 'publish', version: 'v_draft' },
    {
      action: 'firewall',
      project: localId,
      op: 'change',
      changes: [
        {
          action: 'rules.insert',
          value: {
            name: '/private',
            active: true,
            conditionGroup: [{ conditions: [{ type: 'path', op: 'eq', value: '/private' }] }],
            action: { mitigate: { action: 'deny' } },
          },
        },
      ],
    },
    { action: 'redirects', project: localId, op: 'add', redirects: [{ source: '/old', destination: '/new', statusCode: 307, caseSensitive: true }] },
    { action: 'cache', project: localId, op: 'invalidate', tags: ['_N_T_/assets'] },
    { action: 'cache', project: localId, op: 'purge' },
  ])
  assert.equal(under('workspace-network#').length, 0)
})

test('real writes require an admin and recheck membership after reading a draft', async () => {
  const { mine, user } = await workspaces()
  await changeSpace(user.id, 'main', 'invite', { email: 'dev@example.test', role: 'developer' })
  const developer = await viewFor((await loginEmail('dev@example.test')).id)
  delete process.env.ORBIT_DATA
  await assert.rejects(request(developer, { op: 'purge', path: '/assets' }), { message: 'forbidden' })
  await assert.rejects(request({ ...developer, current: { ...developer.current!, role: 'admin' } }, { op: 'purge', path: '/assets' }), {
    message: 'forbidden',
  })
  const pk = 'spaces-space#main'
  const sk = 'member#' + mine.members.find((m) => m.email === ownerEmail)!.id
  const admin = row(pk, sk)!
  let calls = 0
  runtime.orbitNetworkControl = (req) => {
    calls++
    assert.equal(req.op, 'list')
    seed({ ...admin, pk, sk, role: 'viewer' })
    return { ok: true, result: { version: 'v_draft', staging: 'v_draft', rules: [] } }
  }
  await assert.rejects(request(mine, { op: 'publish', kind: 'routing', version: 'v_draft' }), { message: 'forbidden' })
  assert.equal(calls, 1)
})

test('real control errors are normalized without exposing the diagnostic', async () => {
  const { mine } = await workspaces()
  delete process.env.ORBIT_DATA
  runtime.orbitNetworkControl = () => ({ ok: false, error: 'private native control diagnostic' })
  await assert.rejects(request(mine, { op: 'purge', path: '/assets' }), { message: 'unavailable' })
})
