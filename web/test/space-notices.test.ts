import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

import type { SpaceView } from '../src/lib/spaces.ts'
import { changeSpace, createSpace, directory, loginEmail } from '../src/server/space-directory.ts'
import { handleNotices, type NoticeFeed } from '../src/server/space-notices.ts'
import { next, rows, seed } from './memory-table.ts'

const ONE = 'prj-' + 'a'.repeat(32)
const TWO = 'prj-' + 'b'.repeat(32)
const OTHER = 'prj-' + 'c'.repeat(32)
const reject = (work: Promise<unknown>, message: string) => assert.rejects(work, { message })

beforeEach(() => {
  rows.clear()
  next.transaction = next.fail = null
  process.env.ORBIT_DATA = 'sample'
  delete process.env.ORBIT_REGISTRATION
})

async function fixture() {
  const timestamp = Date.now() - 10_000
  const owner = await loginEmail('owner@example.test')
  await createSpace(owner.id, 'First', 'first')
  await createSpace(owner.id, 'Second', 'second')
  await changeSpace(owner.id, 'first', 'invite', { email: 'reader@example.test', role: 'viewer' })
  const reader = await loginEmail('reader@example.test')
  async function view(slug: string, uid = owner.id): Promise<SpaceView> {
    return { ...(await directory(uid, slug)), projects: [], appsDomain: 'apps.example.test' }
  }
  const first = await view('first')
  const second = await view('second')
  const member = await view('first', reader.id)
  function project(space: SpaceView, name: string, id: string) {
    seed({ pk: 'workspace-projects#' + space.current!.id, sk: 'project#' + name, name, id, created: timestamp - 100 })
  }
  project(first, 'alpha', ONE)
  project(first, 'beta', TWO)
  project(second, 'alpha', OTHER)
  function event(space: SpaceView, key: string, fields: Record<string, unknown>) {
    seed({ pk: 'space-events#' + space.current!.id, sk: timestamp + '#' + key, at: timestamp, actor: 'owner', ...fields })
  }
  event(first, 'a', { action: 'git', project: 'alpha', projectId: ONE })
  event(first, 'b', { action: 'upload', project: 'beta', projectId: TWO })
  event(first, 'c', { action: 'invite', project: null })
  event(second, 'a', { action: 'git', project: 'alpha', projectId: OTHER })
  return { first, second, member, timestamp, event }
}

const list = (view: SpaceView, id?: string) => handleNotices(view, { op: 'list', ...(id ? { id } : {}) }) as Promise<NoticeFeed>
const change = (view: SpaceView, op: string, fields: Record<string, unknown>) => handleNotices(view, { op, ...fields })

test('uses immutable project IDs first, falls back for eligible legacy rows, and excludes foreign projects', async () => {
  const { first, timestamp, event } = await fixture()
  event(first, 'legacy', { action: 'automation', project: 'alpha', secret: 'never-return-this' })
  event(first, 'stale-name', { action: 'config', project: 'alpha', at: timestamp - 101 })
  event(first, 'wrong-project', { action: 'automation', project: 'alpha', projectId: OTHER })
  event(first, 'changed-label', { action: 'config', project: 'older-name', projectId: ONE })
  event(first, 'notices-audit', { action: 'notices', project: 'alpha', projectId: ONE })
  event(first, 'expired', { action: 'git', project: 'alpha', projectId: ONE, at: timestamp - 31 * 86_400_000 })
  const result = await list(first, ONE)
  assert.equal(result.sample, true)
  assert.deepEqual(
    result.notices.map((n) => [n.action, n.projectId, n.project]),
    [
      ['automation', ONE, 'alpha'],
      ['config', ONE, 'alpha'],
      ['git', ONE, 'alpha'],
    ],
  )
  assert.equal(result.notices[2].category, 'projects')
  assert.doesNotMatch(JSON.stringify(result), /never-return-this|space-events#/)

  first.projects.push({ id: OTHER, name: 'alpha', host: 'foreign.example.test', created: timestamp })
  await reject(list(first, OTHER), 'not_found')
  await reject(change(first, 'filter', { project: OTHER }), 'not_found')
  const otherNotice = (await list(first, TWO)).notices[0]
  await reject(change(first, 'read', { id: ONE, target: otherNotice.id }), 'not_found')
})

test('event IDs are stable and isolate otherwise identical events and personal read/archive state', async () => {
  const { first, second, member, event } = await fixture()
  event(first, 'duplicate', { action: 'git', project: 'alpha', projectId: ONE })
  const my = await list(first, ONE)
  assert.equal(my.notices.length, 2)
  assert.notEqual(my.notices[0].id, my.notices[1].id)
  assert.equal((await list(first, ONE)).notices[0].id, my.notices[0].id)
  const { id: target } = my.notices[0]
  await change(first, 'read', { target })
  assert.equal((await list(first, ONE)).unread, 1)
  assert.equal((await list(member, ONE)).unread, 2)
  await reject(change(second, 'archive', { target }), 'not_found')
  await change(first, 'archive', { id: ONE, target })
  assert.equal((await list(first, ONE)).notices.length, 1)
  await change(first, 'filter', { status: 'archived' })
  assert.deepEqual(
    (await list(first, ONE)).notices.map((n) => [n.id, n.read, n.archived]),
    [[target, true, true]],
  )
  await change(first, 'restore', { target })
  await change(first, 'unread', { target })
  await change(first, 'filter', { status: 'unread' })
  assert.equal((await list(first, ONE)).unread, 2)
})

test('project, status and category filters and category switches persist only for this user and workspace', async () => {
  const { first, second, member } = await fixture()
  await change(first, 'filter', { project: ONE, category: 'projects', status: 'unread' })
  await change(first, 'category', { category: 'projects', enabled: false })
  assert.deepEqual((await list(first)).filters, { project: ONE, category: 'projects', status: 'unread' })
  assert.equal((await list(first)).notices.length, 0)
  assert.equal((await list(first)).enabled.projects, false)
  assert.equal((await list(member)).enabled.projects, true)
  assert.equal((await list(second)).enabled.projects, true)
  assert.equal((await list(second)).filters.project, 'all')
  assert.equal((await list(first, TWO)).filters.project, TWO)
  assert.equal((await list(first)).filters.project, ONE)
  await change(first, 'filter', { project: 'workspace', category: 'all' })
  assert.deepEqual(
    (await list(first)).notices.map((n) => n.action),
    ['invite'],
  )
  await reject(change(first, 'filter', { id: ONE, project: TWO }), 'invalid_request')
  await reject(change(first, 'category', { category: '__proto__', enabled: true }), 'invalid_request')
})

test('revoked memberships and concurrent project deletion cannot persist notice changes', async () => {
  const { first, member } = await fixture()
  const notice = (await list(member, ONE)).notices[0]
  const target = (await directory(first.user.id, 'first')).members.find((m) => m.email === member.user.email)!
  await changeSpace(first.user.id, 'first', 'remove', { id: target.id })
  await reject(change(member, 'read', { target: notice.id }), 'forbidden')
  next.transaction = () => rows.delete(`workspace-projects#${first.current!.id}|project#alpha`)
  await reject(change(first, 'archive', { id: ONE, target: notice.id }), 'conflict')
  assert.equal(
    [...rows.keys()].some((key) => key.startsWith('space-notices#')),
    false,
  )
})

test('real mode uses the same local activity and never generates preview notifications', async () => {
  const { first } = await fixture()
  delete process.env.ORBIT_DATA
  const result = await list(first)
  assert.equal(result.sample, false)
  assert.equal(result.notices.length, 3)
})

test('bell ignores history filters and marks only current user and workspace read', async () => {
  const { first, second, member } = await fixture()
  await change(first, 'filter', { status: 'archived', project: ONE })
  const inbox = async () => (await handleNotices(first, { op: 'list', inbox: true })) as NoticeFeed
  assert.equal((await list(first)).notices.length, 0)
  assert.equal((await inbox()).unread, 3)
  await handleNotices(first, { op: 'readAll' })
  assert.equal((await inbox()).unread, 0)
  assert.equal((await list(first)).filters.status, 'archived')
  assert.equal((await list(member)).unread, 3)
  assert.equal((await list(second)).unread, 1)
})
