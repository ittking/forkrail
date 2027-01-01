import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { after, beforeEach, test } from 'node:test'
import { next, row, rows, seed } from './memory-table.ts'
import { handleAnalytics } from '../src/server/space-analytics.ts'
import { changeSpace, createSpace, directory, loginEmail } from '../src/server/space-directory.ts'
import type { SpaceView } from '../src/lib/spaces.ts'

const localId = 'prj-' + 'a'.repeat(32)
const otherLocalId = 'prj-' + 'b'.repeat(32)
const remoteId = 'prj-' + 'c'.repeat(32)
const ownerEmail = 'owner@example.test'

// Exercise the actual single-project SQL with a local spy in place of the
// ClickHouse transport. No database listener or credentials are used.
const runtime = globalThis as typeof globalThis & {
  orbitSpaceAnalyticsQuery?: (sql: string, params: Record<string, unknown>) => unknown[]
}
const stub = 'export async function query(sql, params) { return globalThis.orbitSpaceAnalyticsQuery(sql, params) }'
const hook = registerHooks({
  resolve(specifier, context, resolveNext) {
    if (specifier === './clickhouse.ts' && context.parentURL?.endsWith('/server/web-analytics.ts')) {
      return { url: 'data:text/javascript,' + encodeURIComponent(stub), shortCircuit: true }
    }
    return resolveNext(specifier, context)
  },
})
after(() => {
  hook.deregister()
  delete runtime.orbitSpaceAnalyticsQuery
})

beforeEach(() => {
  rows.clear()
  next.fail = next.transaction = null
  process.env.ORBIT_DATA = 'sample'
  process.env.ORBIT_SPACES = '1'
  delete process.env.ORBIT_REGISTRATION
  delete process.env.ORBIT_SPACE_CREATE
  runtime.orbitSpaceAnalyticsQuery = () => {
    throw new Error('Unexpected analytics query')
  }
})

async function viewFor(uid: string, slug = 'main'): Promise<SpaceView> {
  return { ...(await directory(uid, slug)), projects: [], appsDomain: 'apps.example.test' }
}

async function workspaces() {
  const user = await loginEmail(ownerEmail)
  await createSpace(user.id, 'Main', 'main')
  await createSpace(user.id, 'Other', 'other')
  const mine = await viewFor(user.id)
  const other = await viewFor(user.id, 'other')
  for (const [space, id, name] of [
    [mine, localId, 'site'],
    [mine, otherLocalId, 'second'],
    [other, remoteId, 'site'],
  ] as const) {
    seed({ pk: 'workspace-projects#' + space.current!.id, sk: 'project#' + name, id, name, created: 1 })
  }
  return { user, mine, other }
}

const read = (view: SpaceView, data: Record<string, unknown> = {}) => handleAnalytics(view, { op: 'read', id: localId, ...data })

test('sample data is project-scoped and responds to range and environment filters', async () => {
  const { mine, other } = await workspaces()
  assert.deepEqual(await read(mine, { id: undefined }), { mode: 'preview', stats: null })
  const site = await read(mine)
  const second = await read(mine, { id: otherLocalId })
  const remote = await read(other, { id: remoteId })
  assert.equal(site.mode, 'preview')
  assert.notDeepEqual(site.stats?.series, second.stats?.series)
  assert.notDeepEqual(site.stats?.series, remote.stats?.series)
  assert.equal(site.stats?.series.length, 7)
  assert.equal((await read(mine, { range: '24h' })).stats?.series.length, 24)
  assert.ok((await read(mine, { env: 'preview' })).stats!.totals.views < (await read(mine, { env: 'production' })).stats!.totals.views)
  assert.deepEqual(Object.keys(site.stats!.lists), ['path', 'country', 'device', 'referrer'])
})

test('cross-space access, forged context, and revoked membership are rejected', async () => {
  const { user, mine, other } = await workspaces()
  await assert.rejects(read(mine, { id: remoteId, slug: 'other' }), { message: 'not_found' })
  await assert.rejects(read({ ...mine, current: { ...mine.current!, id: other.current!.id } }, { id: remoteId }), { message: 'forbidden' })
  await changeSpace(user.id, 'main', 'invite', { email: 'viewer@example.test', role: 'viewer' })
  const viewer = await viewFor((await loginEmail('viewer@example.test')).id)
  assert.ok((await read(viewer)).stats)
  const member = viewer.members.find((m) => m.email === viewer.user.email)!
  await changeSpace(user.id, 'main', 'remove', { id: member.id })
  await assert.rejects(read(viewer), { message: 'forbidden' })
})

test('malformed input and project deletion during authorization never query analytics', async () => {
  const { mine } = await workspaces()
  for (const data of [{ op: 'global' }, { id: 'site' }, { env: 'test' }, { range: 'all' }]) {
    await assert.rejects(read(mine, data), { message: 'invalid_request' })
  }
  const pk = 'workspace-projects#' + mine.current!.id
  next.transaction = () => rows.delete(pk + '|project#site')
  await assert.rejects(read(mine), { message: 'not_found' })
  delete process.env.ORBIT_SPACES
  await assert.rejects(read(mine), { message: 'unavailable' })
})

test('live reads name only the authorized internal project and discard results after revocation', async () => {
  const { mine } = await workspaces()
  delete process.env.ORBIT_DATA
  const member = mine.members.find((m) => m.email === ownerEmail)!
  let revoke = false
  const queries: { sql: string; params: Record<string, unknown> }[] = []
  runtime.orbitSpaceAnalyticsQuery = (sql, params) => {
    if (sql.includes('system.tables')) return [{ n: 1 }]
    queries.push({ sql, params })
    if (revoke) {
      const pk = 'spaces-space#main'
      const sk = 'member#' + member.id
      seed({ ...row(pk, sk), pk, sk, pending: true })
    }
    return []
  }
  await assert.rejects(read(mine, { id: remoteId }), { message: 'not_found' })
  assert.equal(queries.length, 0)
  assert.deepEqual(await read(mine, { id: undefined }), { mode: 'live', stats: null })
  assert.equal(queries.length, 0)
  const response = await read(mine, { env: 'production', range: '24h', filters: { project: remoteId } })
  assert.equal(response.mode, 'live')
  assert.equal(response.stats?.recorded, true)
  assert.ok(queries.length > 0)
  for (const { sql, params } of queries) {
    assert.match(sql, /project = \{project:String\}/)
    assert.equal(params.project, localId)
    if (params.env !== undefined) assert.equal(params.env, 'production')
    assert.ok(!Object.values(params).includes(remoteId))
  }
  queries.length = 0
  const all = { op: 'workspace', id: undefined }
  await assert.rejects(read(mine, { op: 'workspace', id: remoteId }), { message: 'invalid_request' })
  assert.ok((await read(mine, { ...all, ids: [remoteId] })).stats)
  assert.ok(queries.length > 0)
  for (const { sql, params } of queries) {
    assert.match(sql, /project IN \{project:Array\(String\)\}/)
    assert.deepEqual(new Set(params.project as string[]), new Set([localId, otherLocalId]))
  }
  revoke = true
  await assert.rejects(read(mine, all), { message: 'forbidden' })
  await assert.rejects(read(mine), { message: 'forbidden' })
})
