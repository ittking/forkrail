import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { beforeEach, test } from 'node:test'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { S3Client } from '@aws-sdk/client-s3'
import type { SpaceRole, SpaceView } from '../src/lib/spaces.ts'

process.env.ORBIT_DATA = 'sample'
process.env.ORBIT_SPACES = '1'
const { next, rows, seed, row } = await import('../src/server/preview-table.ts')
const { handleReleases } = await import('../src/server/space-releases.ts')

const ids = ['prj-' + '1'.repeat(32), 'prj-' + '2'.repeat(32), 'prj-' + '3'.repeat(32)]
const deps = ['sample-' + '1'.repeat(32), 'sample-' + '2'.repeat(32), 'sample-' + '3'.repeat(32)]
const user = { id: 'test-user', email: 'member@example.test', name: 'Member', admin: false }
const scope = { id: 'team-a', slug: 'alpha', name: 'Alpha', role: 'owner' as const, domain: null, avatar: null }
const project = { id: ids[0], name: 'first', created: 1, host: 'first.example.test' }
const view: SpaceView = { user, current: scope, spaces: [scope], members: [], projects: [project], canCreate: false, appsDomain: 'example.test' }
const member = { pk: 'spaces-space#alpha', sk: 'member#m', id: 'm', email: user.email, spaceId: scope.id, pending: false, role: 'owner' }

function release(i: number) {
  return {
    pk: 'space-deploy-sample#' + ids[i],
    sk: 'deployment#' + deps[i],
    id: deps[i],
    project: ids[i],
    created: i + 10,
    state: 'ready',
    sample: true,
  }
}
const call = (op: string, options: Record<string, unknown> = {}) => handleReleases(view, { op, id: ids[0], deployment: deps[0], ...options })

beforeEach(() => {
  rows.clear()
  next.fail = null
  next.transaction = null
  seed({ pk: 'spaces-user#' + user.id, sk: 'account', ...user })
  seed({ pk: 'spaces-space#alpha', sk: 'space', ...scope })
  seed({ pk: 'spaces-email#' + user.email, sk: 'space#alpha', id: 'm', slug: scope.slug, spaceId: scope.id })
  seed(member)
  seed({ pk: 'workspace-projects#team-a', sk: 'project#first', ...project })
  seed({ pk: 'workspace-projects#team-a', sk: 'project#second', id: ids[1], name: 'second', created: 1 })
  seed({ pk: 'workspace-projects#team-b', sk: 'project#first', id: ids[2], name: 'first', created: 1 })
  for (let i = 0; i < 3; i++) seed(release(i))
})

test('list uses the authoritative workspace partition and supports an exact project filter', async () => {
  const list = await call('list', { id: undefined, space: 'team-b', slug: 'beta' })
  assert.ok(list.items)
  assert.equal(list.sample, true)
  assert.deepEqual(
    list.items.map((item) => item.projectId),
    [ids[1], ids[0]],
  )
  const filtered = await call('list')
  assert.ok(filtered.items)
  assert.deepEqual(
    filtered.items.map((item) => item.id),
    [deps[0]],
  )
  await assert.rejects(call('list', { id: ids[2] }), { message: 'not_found' })
})

test('details, logs and mutations cannot cross projects or use a stale workspace ID', async () => {
  for (const op of ['detail', 'logs', 'promote', 'rollback', 'redeploy', 'cancel']) {
    await assert.rejects(call(op, { deployment: deps[1] }), { message: 'not_found' })
    await assert.rejects(call(op, { id: ids[2], deployment: deps[2] }), { message: 'not_found' })
  }
  await assert.rejects(handleReleases({ ...view, current: { ...scope, id: 'team-b' } }, { op: 'list' }), { message: 'forbidden' })
  await assert.rejects(call('detail', { id: project.name }), { message: 'invalid_request' })
  await assert.rejects(call('logs', { after: -1 }), { message: 'invalid_request' })
})

test('actual role governs access even if the view still says owner', async () => {
  for (const role of ['viewer', 'developer'] satisfies SpaceRole[]) {
    seed({ ...member, role })
    const detail = await call('detail')
    assert.ok(detail.actions)
    assert.deepEqual(detail.actions, role === 'viewer' ? [] : ['redeploy'])
    await assert.rejects(call('promote'), { message: 'forbidden' })
    await assert.rejects(call('rollback'), { message: 'forbidden' })
  }
  seed({ ...member, role: 'viewer' })
  await assert.rejects(call('logs'), { message: 'forbidden' })
  await assert.rejects(call('redeploy'), { message: 'forbidden' })
  seed({ ...member, pending: true })
  await assert.rejects(call('list'), { message: 'forbidden' })
})

test('membership and project conditions reject changes during authorization', async () => {
  next.transaction = () => seed({ ...member, pending: true })
  await assert.rejects(call('promote'), { message: 'forbidden' })
  seed(member)
  const nativeSend = next.transaction
  assert.equal(nativeSend, null)
  next.transaction = () => seed({ pk: 'workspace-projects#team-a', sk: 'project#first', ...project, id: ids[2] })
  await assert.rejects(call('promote'), { message: 'not_found' })
  assert.equal(row('space-deploy-sample#' + ids[0], 'active'), undefined)
})

test('sample detail, logs, redeploy, promote and rollback stay in preview storage', async (t) => {
  for (const client of [DynamoDBClient, LambdaClient, S3Client]) {
    t.mock.method(client.prototype, 'send', () => assert.fail('sample used a live service'))
  }
  t.mock.method(globalThis, 'fetch', () => assert.fail('sample sent a network request'))
  seed({ ...release(0), log: { key: 'not-for-clients' }, secret: 'not-for-clients' })
  const detail = await call('detail')
  assert.ok(detail.actions)
  assert.ok(detail.actions.includes('promote'))
  assert.doesNotMatch(JSON.stringify(detail), /not-for-clients/)
  assert.deepEqual(await call('logs'), { lines: [], more: false, complete: true, sample: true })
  await assert.rejects(call('rollback'), { message: 'conflict' })
  assert.deepEqual(await call('promote'), { id: deps[0], sample: true })
  const rerun = await call('redeploy')
  assert.ok('id' in rerun && typeof rerun.id === 'string')
  await call('promote', { deployment: rerun.id })
  await call('rollback')
  assert.equal(row('space-deploy-sample#' + ids[0], 'active')?.id, deps[0])
  await assert.rejects(call('promote'), { message: 'conflict' })
})

test('table errors return a short error code without service details', async () => {
  next.fail = 'a credential must not appear in the response'
  await assert.rejects(call('list'), (error) => error instanceof Error && ['conflict', 'unavailable'].includes(error.message))
})

test('sample authorization is checked again in the same transaction as the write', async () => {
  next.transaction = () => {
    next.transaction = () => {
      next.transaction = () => seed({ ...member, role: 'viewer' })
    }
  }
  await assert.rejects(call('promote'), { message: 'forbidden' })
  assert.equal(row('space-deploy-sample#' + ids[0], 'active'), undefined)
})

test('native controls are scoped to the exact record and never called for another project', () => {
  const child = spawnSync(
    process.execPath,
    [
      '--no-warnings',
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict'
    import './test/as-built.ts'
    import { gzipSync } from 'node:zlib'
    import { LambdaClient } from '@aws-sdk/client-lambda'
    import { S3Client } from '@aws-sdk/client-s3'
    import { seed } from './test/memory-table.ts'
    import { handleReleases } from './src/server/space-releases.ts'
    const view = ${JSON.stringify(view)}
    const project = ${JSON.stringify(project)}
    const own = 'ab12ab12'
    const wrong = 'ab12ab13'
    for (const item of ${JSON.stringify([
      { pk: 'spaces-user#' + user.id, sk: 'account', ...user },
      { pk: 'spaces-space#alpha', sk: 'space', ...scope },
      { pk: 'spaces-email#' + user.email, sk: 'space#alpha', id: 'm', slug: scope.slug, spaceId: scope.id },
      member,
      { pk: 'workspace-projects#team-a', sk: 'project#first', ...project },
    ])}) seed(item)
    const call = (op, deployment) => handleReleases(view, { op, id: project.id, deployment })
    const created = new Date().toISOString()
    const dep = (id, projectId) => ({ id, project: projectId, status: 'ready', target: 'production', created, upload: { sha256: 'abc' } })
    const actions = []
    S3Client.prototype.send = async cmd => {
      if (cmd.constructor.name === 'ListObjectsV2Command') return { Contents: [{ Key: 'state/projects/first.json', ETag: 'test' }] }
      const key = cmd.input.Key
      if (key === 'archive/build-log.gz') {
        const line = { seq: 2, t: Date.parse(created), stream: 'stdout', text: 'build output' }
        return { Body: { transformToByteArray: async () => gzipSync(JSON.stringify(line) + '\\n') } }
      }
      const doc = key === 'state/projects/first.json' ? { name: project.id, deployments: [dep(own, project.id), dep(wrong, project.id)] }
        : key === 'state/routes.json' ? { deployments: {}, hosts: {} }
        : key === 'state/settings.json' ? { base_domain: 'apps.example.test' }
        : key === 'state/deployments/' + own + '.json' ? { ...dep(own, project.id), log: { kept: 'archive/build-log.gz', key_sha256: 'not-in-response' } }
        : key === 'state/deployments/' + wrong + '.json' ? dep(wrong, 'other project')
        : assert.fail('Unexpected read: ' + key)
      return { Body: { transformToString: async () => JSON.stringify(doc) } }
    }
    LambdaClient.prototype.send = async cmd => {
      actions.push(JSON.parse(new TextDecoder().decode(cmd.input.Payload)))
      return { Payload: new TextEncoder().encode(JSON.stringify({ ok: true, result: { id: own, project: project.id } })) }
    }
    await assert.rejects(call('promote', wrong), { message: 'not_found' })
    await assert.rejects(call('logs', wrong), { message: 'not_found' })
    const detail = await call('detail', own)
    assert.deepEqual(detail.actions, ['redeploy', 'promote'])
    assert.equal(detail.sample, false)
    assert.doesNotMatch(JSON.stringify(detail), /not-in-response|build-log/)
    const logs = await handleReleases(view, { op: 'logs', id: project.id, deployment: own, after: 1 })
    assert.deepEqual(logs, {
      lines: [{ seq: 2, t: Date.parse(created), stream: 'stdout', text: 'build output' }],
      more: false, complete: true, sample: false,
    })
    await assert.rejects(call('rollback', own), { message: 'conflict' })
    assert.deepEqual(await call('promote', own), { id: own, sample: false })
    assert.deepEqual(actions, [{ action: 'promote', id: own, preview_env: 'refuse', actor: 'workspace:' + view.user.id, via: 'dashboard', role: 'member' }])
  `,
    ],
    {
      cwd: new URL('../', import.meta.url),
      encoding: 'utf8',
      env: { ...process.env, ORBIT_DATA: '', ORBIT_STORE: '{"mode":"s3"}' },
    },
  )
  assert.equal(child.status, 0, child.stderr)
})
