import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { KMSClient } from '@aws-sdk/client-kms'
import { beforeEach, test } from 'node:test'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { next, row, rows, seed } from './memory-table.ts'
import type { SpaceView } from '../src/lib/spaces.ts'
import { handleAutomation, handleDeployHookCallback, type AutomationList } from '../src/server/space-automation.ts'
import { changeSpace, createSpace, directory, loginEmail, spaceMembershipCheck } from '../src/server/space-directory.ts'

const ONE = 'prj-' + 'a'.repeat(32)
const TWO = 'prj-' + 'b'.repeat(32)
const THREE = 'prj-' + 'c'.repeat(32)
const fail = (request: Promise<unknown>, message: string) => assert.rejects(request, { message })

beforeEach(() => {
  rows.clear()
  next.transaction = next.fail = null
  process.env.ORBIT_DATA = 'sample'
  delete process.env.ORBIT_REGISTRATION
})

async function fixture() {
  const owner = await loginEmail('owner@example.test')
  await createSpace(owner.id, 'One', 'one')
  await createSpace(owner.id, 'Two', 'two')
  const a = (await directory(owner.id, 'one')).current!
  const b = (await directory(owner.id, 'two')).current!
  for (const [space, id, name] of [
    [a.id, ONE, 'app'],
    [a.id, THREE, 'other'],
    [b.id, TWO, 'app'],
  ]) {
    seed({ pk: 'workspace-projects#' + space, sk: 'project#' + name, id, name, created: 1 })
  }
  async function view(user = owner, slug = 'one'): Promise<SpaceView> {
    return { ...(await directory(user.id, slug)), projects: [], appsDomain: 'apps.example.test' }
  }
  return { owner, view }
}
async function list(view: SpaceView, op: string, id?: string) {
  return handleAutomation(view, { op, ...(id ? { id } : {}) }) as Promise<AutomationList>
}

test('lists workspace projects and will not use another workspace or a forged project from the view', async () => {
  const { view } = await fixture()
  const a = await view()
  assert.deepEqual(
    (await list(a, 'schedules')).rows.map((r) => r.projectId),
    [ONE, THREE],
  )
  assert.deepEqual(
    (await list(a, 'schedules', THREE)).rows.map((r) => r.projectId),
    [THREE],
  )
  a.projects.push({ id: TWO, name: 'app', host: 'outside.example.test', created: 1 })
  await fail(list(a, 'workflows', TWO), 'not_found')
  await fail(handleAutomation(a, { op: 'schedule_run', id: TWO, target: 'example', space: (await view(undefined, 'two')).current }), 'not_found')
  await fail(handleAutomation(a, { op: 'constructor' }), 'invalid_request')
  await fail(list(a, 'queues', 'app'), 'invalid_request')
  await handleAutomation(a, { op: 'schedule_disable', id: ONE, target: 'example' })
  assert.equal((await list(a, 'schedules', ONE)).rows[0].status, 'inactive')
  assert.equal((await list(a, 'schedules', THREE)).rows[0].status, 'active')
  assert.equal((await list(await view(undefined, 'two'), 'schedules', TWO)).rows[0].status, 'active')
})

test('readers cannot mutate even if the stale view says owner or admin', async () => {
  const { owner, view } = await fixture()
  await changeSpace(owner.id, 'one', 'invite', { email: 'viewer@example.test', role: 'viewer' })
  const viewer = await loginEmail('viewer@example.test')
  const stale = await view(viewer)
  stale.current!.role = 'owner'
  assert.deepEqual((await list(stale, 'queues', ONE)).rows[0].actions, [])
  await fail(handleAutomation(stale, { op: 'queue_retry', id: ONE, target: 'example' }), 'forbidden')
  await fail(handleAutomation(stale, { op: 'webhook_create', name: 'notify' }), 'forbidden')
})

test('preview workflows, queues, deployment hooks and webhooks stay local and separate', async () => {
  const { view } = await fixture()
  const a = await view()
  assert.equal((await list(a, 'workflows', ONE)).sample, true)
  await handleAutomation(a, { op: 'workflow_rerun', id: ONE, target: 'example' })
  assert.equal((await list(a, 'workflows', ONE)).rows[0].status, 'running')
  await handleAutomation(a, { op: 'workflow_cancel', id: ONE, target: 'example' })
  assert.equal((await list(a, 'workflows', ONE)).rows[0].status, 'cancelled')
  await handleAutomation(a, { op: 'queue_retry', id: ONE, target: 'example' })
  assert.equal((await list(a, 'queues', ONE)).rows[0].count, 0)
  await handleAutomation(a, { op: 'deploy_hook_create', id: ONE, name: 'Content published' })
  const hooks = (await list(a, 'deploy_hooks', ONE)).rows
  assert.equal(hooks.length, 2)
  assert.ok(hooks.some((h) => h.name === 'Content published'))
  await handleAutomation(a, { op: 'deploy_hook_remove', id: ONE, target: 'example' })
  assert.equal((await list(a, 'deploy_hooks', ONE)).rows.length, 1)
  await handleAutomation(a, { op: 'webhook_create', name: 'Workspace', url: 'https://unused.example.test/token', secret: 'never-store-this' })
  const webhooks = (await list(a, 'webhooks')).rows
  assert.ok(webhooks.some((h) => h.projectId === null && h.name === 'Workspace'))
  assert.ok(!(await list(a, 'webhooks', ONE)).rows.some((h) => h.name === 'Workspace'))
  assert.doesNotMatch(JSON.stringify([...rows.values()]), /never-store-this|unused\.example\.test/)
  await handleAutomation(a, { op: 'webhook_remove', target: webhooks.find((h) => h.name === 'Workspace')!.id })
  assert.ok(!(await list(a, 'webhooks')).rows.some((h) => h.name === 'Workspace'))
})

test('project deletion between authorization and preview persistence stops the transaction', async () => {
  const { view } = await fixture()
  const a = await view()
  next.transaction = () => {
    rows.delete(`workspace-projects#${a.current!.id}|project#app`)
  }
  await fail(handleAutomation(a, { op: 'schedule_run', id: ONE, target: 'example' }), 'conflict')
  assert.equal(
    [...rows.keys()].some((k) => k.startsWith('space-automation-preview#')),
    false,
  )
})

test('native webhook registration is bound to one project and protects targets and secrets', async (t) => {
  const { view } = await fixture()
  const a = await view()
  const b = await view(undefined, 'two')
  process.env.ORBIT_DATA = 'live'
  seed({ pk: 'notify', sk: 'webhook#123456789abc', id: '123456789abc', url: 'https://global.example.test/private', secret: 'global-secret' })
  const encrypt = t.mock.method(KMSClient.prototype, 'send', async () => ({ CiphertextBlob: Buffer.from('sealed-signing-key') }))
  const send = t.mock.method(LambdaClient.prototype, 'send', async () => ({
    Payload: Buffer.from(JSON.stringify({ ok: false, status: 502, error: 'must-not-return' })),
  }))
  const make = (fields: Record<string, unknown>) => handleAutomation(a, { op: 'webhook_create', id: ONE, name: 'Deploy notice', ...fields })
  await fail(make({ url: 'https://127.0.0.1/hidden' }), 'invalid_request')
  await fail(make({ url: 'https://receiver.example.test', events: ['server.backup.failed'] }), 'invalid_request')
  await fail(make({ id: TWO, url: 'https://receiver.example.test' }), 'not_found')
  assert.equal(encrypt.mock.callCount(), 0)
  const created = await make({ url: 'https://receiver.example.test/private?token=opaque', projects: 'all' })
  assert.ok('id' in created && created.id && created.signingSecret)
  assert.match(created.signingSecret, /^[a-f0-9]{64}$/)
  const saved = row('notify', 'webhook#' + created.id)!
  assert.deepEqual(saved.projects, [ONE])
  assert.deepEqual(saved.events, ['deployment.succeeded', 'deployment.error'])
  assert.equal(saved.secret, Buffer.from('sealed-signing-key').toString('base64'))
  const found = await list(a, 'webhooks', ONE)
  assert.equal(found.rows[0].detail, 'receiver.example.test')
  assert.doesNotMatch(JSON.stringify(found), /opaque|global-secret|private|sealed-signing-key/)
  assert.deepEqual((await list(b, 'webhooks', TWO)).rows, [])
  await fail(handleAutomation(a, { op: 'webhook_remove', id: ONE, target: '123456789abc' }), 'not_found')
  await fail(handleAutomation(b, { op: 'webhook_test', id: TWO, target: created.id }), 'not_found')
  assert.equal(send.mock.callCount(), 0)
  assert.deepEqual(await handleAutomation(a, { op: 'webhook_test', id: ONE, target: created.id }), { ok: false, sample: false, status: 502 })
  assert.equal(send.mock.callCount(), 1)
  await handleAutomation(a, { op: 'webhook_remove', id: ONE, target: created.id })
  assert.equal(row('notify', 'webhook#' + created.id), undefined)
  assert.deepEqual((await list(a, 'webhooks', ONE)).rows, [])
})

test('machine callback binds the slug, project, secret and original membership', async (t) => {
  const { owner, view } = await fixture()
  await changeSpace(owner.id, 'one', 'invite', { email: 'admin@example.test', role: 'admin' })
  const admin = await loginEmail('admin@example.test')
  const a = await view(admin)
  const membership = await spaceMembershipCheck(admin.id, 'one')
  const secret = 'a'.repeat(40)
  const hook = 'abcd12345678'
  seed({
    pk: `space-deploy-hooks#${a.current!.id}#${ONE}`,
    sk: hook,
    uid: admin.id,
    digest: createHash('sha256').update(secret).digest('hex'),
    membership: membership.ConditionCheck!.Key!.sk.S!,
  })
  const invoke = t.mock.method(LambdaClient.prototype, 'send', async () => ({
    Payload: Buffer.from(JSON.stringify({ ok: true, result: { project: ONE, id: 'b1234567', private: 'native-result' } })),
  }))
  const call = (slug = 'one', project = ONE, key = secret, method = 'POST') =>
    handleDeployHookCallback(new Request('https://console.example.test', { method }), slug, project, hook, key)
  assert.equal((await call()).status, 404)
  delete process.env.ORBIT_DATA
  assert.equal((await call('two')).status, 404)
  assert.equal((await call('one', TWO)).status, 404)
  assert.equal((await call('one', ONE, 'b'.repeat(40))).status, 404)
  assert.equal((await call('one', ONE, secret, 'GET')).status, 405)
  const accepted = await call()
  assert.equal(accepted.status, 202)
  assert.deepEqual(await accepted.json(), { id: 'b1234567' })
  const member = (await directory(owner.id, 'one')).members.find((m) => m.email === admin.email)!
  await changeSpace(owner.id, 'one', 'remove', { id: member.id })
  await changeSpace(owner.id, 'one', 'invite', { email: admin.email, role: 'admin' })
  await loginEmail(admin.email)
  assert.equal((await call()).status, 404)
  assert.equal(invoke.mock.callCount(), 1)
})

test('native deploy hook creation returns only a canonical callback and persists no raw token', async (t) => {
  const { view } = await fixture()
  const a = await view()
  delete process.env.ORBIT_DATA
  t.mock.property(process, 'env', { ...process.env, ORBIT_CONSOLE_ORIGIN: 'https://console.example.test' })
  const secret = 'b'.repeat(40)
  const id = '0123456789ab'
  const sends = t.mock.method(LambdaClient.prototype, 'send', async () => ({
    Payload: Buffer.from(JSON.stringify({ ok: true, result: { project: ONE, hook: { id }, secret, url: 'https://untrusted.example.test' } })),
  }))
  const created = await handleAutomation(a, { op: 'deploy_hook_create', id: ONE, name: 'CMS', branch: 'main' })
  assert.ok('callback' in created && created.callback)
  assert.equal(created.callback, `https://console.example.test/api/workspaces/one/deploy-hooks/${ONE}/${id}/${secret}`)
  assert.doesNotMatch(JSON.stringify([...rows.values()]), new RegExp(secret))
  assert.equal(sends.mock.callCount(), 1)
})

test('native schedule changes use exactly the authorized internal project ID and never return control details', async (t) => {
  const { view } = await fixture()
  const a = await view()
  delete process.env.ORBIT_DATA
  const calls: Record<string, unknown>[] = []
  t.mock.method(LambdaClient.prototype, 'send', async (command: { input: { Payload: Uint8Array } }) => {
    calls.push(JSON.parse(new TextDecoder().decode(command.input.Payload)))
    return { Payload: new TextEncoder().encode(JSON.stringify({ ok: true, result: { project: ONE, secret: 'internal-only' } })) }
  })
  const result = await handleAutomation(a, { op: 'schedule_run', id: ONE, target: 'daily', project: TWO, role: 'owner' })
  assert.deepEqual(result, { ok: true, sample: false })
  assert.deepEqual(calls, [
    { action: 'schedules', op: 'run', project: ONE, key: 'daily', actor: 'workspace:' + a.user.id, via: 'dashboard', role: 'member' },
  ])
  await fail(handleAutomation(a, { op: 'schedule_disable', id: TWO, target: 'daily' }), 'not_found')
  await fail(handleAutomation(a, { op: 'schedule_disable', id: ONE, target: '../daily' }), 'invalid_request')
  assert.equal(calls.length, 1)
})
