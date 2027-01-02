import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { next, rows } from './memory-table.ts'
import { Cancelled, get, put, transact } from '../src/server/web-table.ts'
import { canLogin, changeSpace, createSpace, directory, loginEmail, spaceMembershipCheck } from '../src/server/space-directory.ts'

const OWNER = 'owner@example.test'
const TEAM = 'team'
const rejects = (promise: Promise<unknown>, message: string) => assert.rejects(promise, { message })

beforeEach(() => {
  rows.clear()
  next.transaction = next.fail = null
  process.env.ORBIT_ADMIN_EMAIL = OWNER
  delete process.env.ORBIT_DATA
  delete process.env.ORBIT_REGISTRATION
  delete process.env.ORBIT_SPACE_CREATE
})

async function team() {
  const owner = await loginEmail(OWNER)
  await createSpace(owner.id, 'Team', TEAM)
  return owner
}

async function invite(owner: string, email: string, role: string) {
  await changeSpace(owner, TEAM, 'invite', { email, role })
  return loginEmail(email)
}

async function seat(owner: string, email: string) {
  const result = (await directory(owner, TEAM)).members.find((m) => m.email === email)
  assert.ok(result)
  return result
}

test('only the first configured email bootstraps the instance administrator, with no automatic space', async () => {
  assert.equal(await canLogin('someone@example.test'), false)
  await rejects(loginEmail('someone@example.test'), 'forbidden')
  assert.equal(await canLogin(' Owner@Example.Test '), true)
  const [first, second] = await Promise.all([loginEmail(OWNER), loginEmail(' Owner@Example.Test ')])
  assert.deepEqual(first, second)
  assert.deepEqual(first, { id: first.id, email: OWNER, name: 'owner', admin: true })
  assert.deepEqual(await directory(first.id), { user: first, spaces: [], current: null, members: [], canCreate: true })
  process.env.ORBIT_ADMIN_EMAIL = 'someone@example.test'
  assert.equal(await canLogin('someone@example.test'), false)
  await rejects(loginEmail('someone@example.test'), 'forbidden')
})

test('sample mode bootstraps owner@example.test and open policies are explicit', async () => {
  process.env.ORBIT_DATA = 'sample'
  process.env.ORBIT_ADMIN_EMAIL = 'custom@example.test'
  assert.equal(await canLogin('custom@example.test'), false)
  assert.equal((await loginEmail(OWNER)).admin, true)
  process.env.ORBIT_REGISTRATION = 'open'
  const user = await loginEmail('custom@example.test')
  assert.equal(user.admin, false)
  assert.equal((await directory(user.id)).canCreate, false)
  await rejects(createSpace(user.id, 'My space', 'my-space'), 'forbidden')
  process.env.ORBIT_SPACE_CREATE = 'open'
  assert.equal((await directory(user.id)).canCreate, true)
  const created = await createSpace(user.id, '我的空间', 'my-space')
  assert.equal(created.slug, 'my-space')
  assert.equal(created.id, (await directory(user.id, 'my-space')).current?.id)
})

test('create validates input, claims a slug atomically and always returns a null domain', async () => {
  const owner = await loginEmail(OWNER)
  await rejects(createSpace(owner.id, '  ', TEAM), 'invalid_name')
  await rejects(createSpace(owner.id, 'Team', 'bad slug'), 'invalid_slug')
  await rejects(loginEmail('bad address'), 'invalid_email')
  const result = await Promise.allSettled([createSpace(owner.id, ' Team ', TEAM), createSpace(owner.id, ' Team ', TEAM)])
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
  const failed = result.find((r) => r.status === 'rejected')
  assert.equal(failed?.reason.message, 'slug_taken')
  const view = await directory(owner.id, TEAM)
  assert.deepEqual(view.current, { id: view.current!.id, slug: TEAM, name: 'Team', role: 'owner', domain: null, avatar: null })
  assert.deepEqual(view.spaces, [view.current])
  assert.notEqual(view.members[0].id, owner.id)
  await rejects(directory(owner.id, 'missing'), 'not_found')
})

test('verified sign-in accepts all invitations for the normalized email', async () => {
  const owner = await team()
  const email = 'guest@example.test'
  await createSpace(owner.id, 'Other', 'other')
  await changeSpace(owner.id, TEAM, 'invite', { email: ' Guest@Example.Test ', role: 'viewer' })
  await changeSpace(owner.id, 'other', 'invite', { email, role: 'developer' })
  await rejects(changeSpace(owner.id, TEAM, 'invite', { email, role: 'viewer' }), 'already_member')
  const pending = await seat(owner.id, email)
  assert.equal(pending.pending, true)
  assert.equal(await canLogin(email), true)
  const [guest, concurrent] = await Promise.all([loginEmail(email), loginEmail(email)])
  assert.equal(guest.id, concurrent.id)
  assert.equal(guest.admin, false)
  const view = await directory(guest.id, TEAM)
  assert.deepEqual(
    view.spaces.map(({ slug, role }) => [slug, role]),
    [
      ['other', 'developer'],
      [TEAM, 'viewer'],
    ],
  )
  assert.deepEqual(await seat(owner.id, email), { ...pending, pending: false })
})

test('unverified invitations, removed invitations and instance admins alone do not confer membership', async () => {
  const owner = await team()
  process.env.ORBIT_REGISTRATION = 'open'
  const existing = await loginEmail('existing@example.test')
  delete process.env.ORBIT_REGISTRATION
  await changeSpace(owner.id, TEAM, 'invite', { email: existing.email, role: 'developer' })
  await rejects(directory(existing.id, TEAM), 'forbidden')
  await rejects(changeSpace(existing.id, TEAM, 'rename', { name: 'No' }), 'forbidden')
  await changeSpace(owner.id, TEAM, 'invite', { email: 'revoked@example.test', role: 'viewer' })
  const revoked = await seat(owner.id, 'revoked@example.test')
  await changeSpace(owner.id, TEAM, 'remove', { id: revoked.id })
  assert.equal(await canLogin(revoked.email), false)
  await rejects(loginEmail(revoked.email), 'forbidden')

  process.env.ORBIT_SPACE_CREATE = 'open'
  await createSpace(existing.id, 'Private', 'private')
  await rejects(directory(owner.id, 'private'), 'forbidden')
})

test('revoking the final invite during verified signup cannot leave a new account', async () => {
  const owner = await team()
  const email = 'raced@example.test'
  await changeSpace(owner.id, TEAM, 'invite', { email, role: 'viewer' })
  const invited = await seat(owner.id, email)
  next.transaction = () => {
    rows.delete(`spaces-email#${email}|space#${TEAM}`)
    rows.delete(`spaces-space#${TEAM}|member#${invited.id}`)
  }
  await rejects(loginEmail(email), 'forbidden')
  assert.equal(await canLogin(email), false)
  assert.equal([...rows.keys()].filter((key) => key.startsWith('spaces-user#')).length, 1)
})

test('workspace admins manage developer and viewer memberships, while owners manage privileged roles and names', async () => {
  const owner = await team()
  const admin = await invite(owner.id, 'admin@example.test', 'admin')
  const developer = await invite(admin.id, 'dev@example.test', 'developer')
  const dev = await seat(owner.id, developer.email)
  const own = await seat(owner.id, owner.email)
  const adminSeat = await seat(owner.id, admin.email)
  await rejects(changeSpace(admin.id, TEAM, 'invite', { email: 'other@example.test', role: 'owner' }), 'forbidden')
  await rejects(changeSpace(admin.id, TEAM, 'invite', { email: 'other@example.test', role: 'admin' }), 'forbidden')
  await rejects(changeSpace(admin.id, TEAM, 'role', { id: dev.id, role: 'owner' }), 'forbidden')
  await rejects(changeSpace(admin.id, TEAM, 'remove', { id: own.id }), 'forbidden')
  await rejects(changeSpace(admin.id, TEAM, 'role', { id: adminSeat.id, role: 'developer' }), 'forbidden')
  await rejects(changeSpace(admin.id, TEAM, 'rename', { name: 'No' }), 'forbidden')
  await rejects(changeSpace(developer.id, TEAM, 'invite', { email: 'other@example.test', role: 'viewer' }), 'forbidden')
  await rejects(changeSpace(owner.id, TEAM, 'role', { id: dev.id, role: 'member' }), 'invalid_role')
  await changeSpace(admin.id, TEAM, 'role', { id: dev.id, role: 'viewer' })
  assert.equal((await directory(developer.id, TEAM)).current?.role, 'viewer')
  await changeSpace(owner.id, TEAM, 'rename', { name: ' 新团队 ' })
  assert.equal((await directory(developer.id, TEAM)).current?.name, '新团队')
  await changeSpace(admin.id, TEAM, 'remove', { id: dev.id })
  await rejects(directory(developer.id, TEAM), 'forbidden')
})

test('a pending owner is not counted and concurrent departures preserve an active owner', async () => {
  const owner = await team()
  const email = 'heir@example.test'
  const own = await seat(owner.id, OWNER)
  await changeSpace(owner.id, TEAM, 'invite', { email, role: 'owner' })
  await rejects(changeSpace(owner.id, TEAM, 'leave', {}), 'last_owner')
  await rejects(changeSpace(owner.id, TEAM, 'role', { id: own.id, role: 'admin' }), 'last_owner')
  await rejects(changeSpace(owner.id, TEAM, 'remove', { id: own.id }), 'last_owner')
  const heir = await loginEmail(email)
  const result = await Promise.allSettled([changeSpace(owner.id, TEAM, 'leave', {}), changeSpace(heir.id, TEAM, 'leave', {})])
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(result.find((r) => r.status === 'rejected')?.reason.message, 'last_owner')
  const remaining = result[0].status === 'fulfilled' ? heir : owner
  assert.equal((await directory(remaining.id, TEAM)).current?.role, 'owner')
})

test('membership guards fail with concurrent removal, re-invitation or role change', async () => {
  const owner = await team()
  const email = 'admin@example.test'
  const admin = await invite(owner.id, email, 'admin')
  const original = await seat(owner.id, email)
  const originalGuard = await spaceMembershipCheck(admin.id, TEAM)
  const demoProject = { pk: 'demo-space-project', sk: 'project' }
  await changeSpace(owner.id, TEAM, 'remove', { id: original.id })
  assert.equal((await loginEmail(email)).id, admin.id)
  await rejects(spaceMembershipCheck(admin.id, TEAM), 'forbidden')
  const returned = await invite(owner.id, email, 'admin')
  assert.equal(returned.id, admin.id)
  const replacement = await seat(owner.id, email)
  assert.notEqual(replacement.id, original.id)
  await rejects(changeSpace(owner.id, TEAM, 'remove', { id: original.id }), 'not_found')
  await assert.rejects(transact([originalGuard, put({ ...demoProject, domain: 'old.example.test' })]), Cancelled)
  assert.equal(await get(demoProject), null)

  const validGuard = await spaceMembershipCheck(admin.id, TEAM)
  await transact([validGuard, put({ ...demoProject, domain: 'new.example.test' })])
  const staleRole = await spaceMembershipCheck(admin.id, TEAM)
  await changeSpace(owner.id, TEAM, 'role', { id: replacement.id, role: 'viewer' })
  await rejects(spaceMembershipCheck(admin.id, TEAM), 'forbidden')
  await assert.rejects(transact([staleRole, put({ ...demoProject, domain: 'stale.example.test' })]), Cancelled)
  assert.equal((await get(demoProject))?.domain, 'new.example.test')
  await spaceMembershipCheck(admin.id, TEAM, ['viewer'])
})

test('workspace avatars are validated, stored, replaced and removed by owners only', async () => {
  const owner = await team()
  const admin = await invite(owner.id, 'avatar-admin@example.test', 'admin')
  const image =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2ZQAAAABJRU5ErkJggg=='
  const replacement =
    'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='
  await rejects(createSpace(owner.id, 'Bad Avatar', 'bad-avatar', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), 'invalid_avatar')
  await rejects(createSpace(owner.id, 'Bad Avatar', 'bad-avatar', 'data:image/png;base64,AAAA'), 'invalid_avatar')
  await createSpace(owner.id, 'With Avatar', 'with-avatar', image)
  assert.equal((await directory(owner.id, 'with-avatar')).current?.avatar, image)
  await rejects(changeSpace(admin.id, 'with-avatar', 'avatar', { avatar: replacement }), 'forbidden')
  await rejects(changeSpace(owner.id, 'with-avatar', 'avatar', { avatar: 'not-an-image' }), 'invalid_avatar')
  await rejects(changeSpace(owner.id, 'with-avatar', 'avatar', {}), 'invalid_avatar')
  await changeSpace(owner.id, 'with-avatar', 'avatar', { avatar: replacement })
  assert.equal((await directory(owner.id, 'with-avatar')).current?.avatar, replacement)
  await changeSpace(owner.id, 'with-avatar', 'avatar', { avatar: null })
  assert.equal((await directory(owner.id, 'with-avatar')).current?.avatar, null)
})
