import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'
import type { SpaceView } from '../src/lib/spaces.ts'
import { next, rows } from './memory-table.ts'
import { changeSpace, createSpace, directory, loginEmail } from '../src/server/space-directory.ts'
import { createProject } from '../src/server/space-projects.ts'
import { put, transact } from '../src/server/web-table.ts'

const OWNER = 'owner@example.test'
type Query = (sql: string, params: Record<string, unknown>) => Promise<unknown[]>
const calls: { sql: string; params: Record<string, unknown> }[] = []
let respond: Query = async () => {
  throw new Error('Queries must be mocked')
}
Object.assign(globalThis, {
  spaceInsightsTestQuery: (sql: string, params: Record<string, unknown>) => {
    calls.push({ sql, params })
    return respond(sql, params)
  },
})
const hook = registerHooks({
  resolve(specifier, context, resolve) {
    if (specifier === './clickhouse.ts' && context.parentURL?.endsWith('/space-insights.ts')) {
      return { shortCircuit: true, url: 'data:text/javascript,export%20const%20query%20%3D%20globalThis.spaceInsightsTestQuery' }
    }
    return resolve(specifier, context)
  },
})
const { handleInsights } = await import('../src/server/space-insights.ts')
hook.deregister()

beforeEach(() => {
  rows.clear()
  next.transaction = next.fail = null
  process.env.ORBIT_DATA = 'sample'
  process.env.ORBIT_ADMIN_EMAIL = OWNER
  calls.length = 0
  respond = async () => {
    throw new Error('Queries must be mocked')
  }
})

async function fixture() {
  const owner = await loginEmail(OWNER)
  await createSpace(owner.id, 'One', 'one')
  await createSpace(owner.id, 'Two', 'two')
  async function view(slug: string, id = owner.id): Promise<SpaceView> {
    return { ...(await directory(id, slug)), projects: [], appsDomain: 'apps.example.test' }
  }
  const one = await view('one')
  const two = await view('two')
  const first = await createProject(owner.id, one.current!, 'api')
  const second = await createProject(owner.id, one.current!, 'web')
  const foreign = await createProject(owner.id, two.current!, 'api')
  return { owner, one, two, first, second, foreign, view }
}

test('canonical project IDs isolate same-name projects and workspace totals', async () => {
  const { one, two, first, second, foreign } = await fixture()
  one.projects = [foreign] // This cached UI list cannot authorize access.
  const range = '24h'
  const result = await handleInsights(one, { op: 'overview', range })
  const local = await handleInsights(one, { op: 'overview', id: first.id, range })
  const other = await handleInsights(two, { op: 'overview', id: foreign.id, range })
  assert.equal(result.op, 'overview')
  assert.equal(local.op, 'overview')
  assert.equal(other.op, 'overview')
  if (result.op !== 'overview' || local.op !== 'overview' || other.op !== 'overview') return
  assert.equal(result.preview, true)
  assert.deepEqual(result.projects.map((p) => p.id).sort(), [first.id, second.id].sort())
  assert.ok(result.totals.requests > local.totals.requests)
  assert.notDeepEqual(local.series, other.series)
  assert.deepEqual(
    local.resources.map((p) => p.project),
    [first.id],
  )
  assert.equal(calls.length, 0)
  await assert.rejects(handleInsights(one, { op: 'overview', id: foreign.id }), { message: 'not_found' })
  await assert.rejects(handleInsights(one, { op: 'logs', slug: 'two' }), { message: 'forbidden' })
  await assert.rejects(handleInsights(one, { op: 'logs', id: 'api' }), { message: 'invalid_request' })
  await assert.rejects(handleInsights(one, { op: 'logs', range: '__proto__' }), { message: 'invalid_request' })
  await assert.rejects(handleInsights(one, { op: 'delete' }), { message: 'invalid_request' })
})

test('members can read metadata, and revoked access or replaced workspace identity is rejected', async () => {
  const { owner, first, foreign, view } = await fixture()
  const email = 'reader@example.test'
  await changeSpace(owner.id, 'one', 'invite', { email, role: 'viewer' })
  const reader = await loginEmail(email)
  const access = await view('one', reader.id)
  const result = await handleInsights(access, { op: 'logs', id: first.id })
  assert.equal(result.op, 'logs')
  if (result.op !== 'logs') return
  assert.equal(result.preview, true)
  assert.ok(result.events.length > 0)
  assert.ok(result.events.every((event) => event.project === first.id))
  assert.doesNotMatch(JSON.stringify(result.events), /"(line|path|query|headers|worker)":/)
  await assert.rejects(handleInsights(access, { op: 'logs', id: foreign.id }), { message: 'not_found' })
  const mismatched = { ...access, current: { ...access.current!, id: 'different-space-generation' } }
  await assert.rejects(handleInsights(mismatched, { op: 'overview' }), { message: 'forbidden' })
  await changeSpace(owner.id, 'one', 'remove', { id: access.members.find((member) => member.email === email)!.id })
  await assert.rejects(handleInsights(access, { op: 'logs' }), { message: 'forbidden' })
})

test('live reads use bound scoped IDs, omit sensitive fields, and never fall back to preview data', async () => {
  const { one, first, foreign } = await fixture()
  delete process.env.ORBIT_DATA
  const now = Date.now() - 1000
  respond = async (sql) =>
    sql.includes('orbit.app_logs')
      ? [
          { project: first.id, time: now, stream: 'stderr', level: 'warning', line: 'credential-example' },
          { project: foreign.id, time: now, stream: 'stdout', level: 'info' },
        ]
      : [{ project: first.id, time: now, method: 'GET', status: 503, durationMs: 9, path: '/credential-example' }]
  const result = await handleInsights(one, { op: 'logs', id: first.id })
  assert.equal(result.preview, false)
  assert.equal(result.op, 'logs')
  if (result.op !== 'logs') return
  assert.equal(result.events.length, 2)
  assert.ok(result.events.every((event) => event.project === first.id))
  assert.doesNotMatch(JSON.stringify(result), /credential-example/)
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.deepEqual(call.params.ids, [first.id])
    assert.match(call.sql, /\.project IN \{ids:Array\(String\)\}/)
    assert.doesNotMatch(call.sql, /\.(line|path|query|client|worker|headers)\b/)
  }

  calls.length = 0
  respond = async (sql, params) =>
    sql.includes('requests_1m')
      ? [{ time: params.from, requests: 7, errors: 1, bytes: 120, durationMs: 21 }]
      : [
          { project: first.id, cpuMs: 2, memoryMiB: 24 },
          { project: foreign.id, cpuMs: 999, memoryMiB: 999 },
        ]
  const aggregate = await handleInsights(one, { op: 'overview', id: first.id })
  assert.equal(aggregate.op, 'overview')
  if (aggregate.op !== 'overview') return
  assert.deepEqual(aggregate.totals, { requests: 7, errors: 1, bytes: 120, avgMs: 3 })
  assert.deepEqual(aggregate.resources, [{ project: first.id, cpuMs: 2, memoryMiB: 24 }])
  assert.ok(calls.every((call) => JSON.stringify(call.params.ids) === JSON.stringify([first.id])))
  respond = async () => {
    throw new Error('endpoint details must not be returned')
  }
  await assert.rejects(handleInsights(one, { op: 'overview', id: first.id }), { message: 'unavailable' })
})

test('a project reassigned during a live read cannot return results', async () => {
  const { one, first, foreign } = await fixture()
  delete process.env.ORBIT_DATA
  let changed = false
  respond = async () => {
    if (!changed) {
      changed = true
      await transact([put({ pk: 'workspace-projects#' + one.current!.id, sk: 'project#' + first.name, name: first.name, id: foreign.id })])
    }
    return []
  }
  await assert.rejects(handleInsights(one, { op: 'logs', id: first.id }), { message: 'conflict' })
})
