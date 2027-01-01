// npm test
//
// Signing in with a link made on a server of one's own (`forkrail sign-in`; src/server/accounts.ts):
// it works once and for as long as it says, always signs in the same person as an owner of the
// team, and needs no GitHub account. Signing in with GitHub goes on as before. The table is one in memory.

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

import { next, row, rows, seed, under } from './memory-table.ts'

const accounts = await import('../src/server/accounts.ts')

const FROM = { ip: '203.0.113.7', agent: 'a test' }
const SECRET = 'ab'.repeat(32)
const link = (secret = SECRET, minutes = 15) => seed({ pk: `signin#${accounts.digest(secret)}`, sk: 'link', created: Date.now(), expires: Date.now() + minutes * 60_000 })
const maya = { id: 7, login: 'maya', name: 'Maya', avatar: null }

beforeEach(() => rows.clear())

test('the first link makes the team and its owner, who has no GitHub account', async () => {
  link()
  const signedIn = await accounts.signInByLink(SECRET, FROM)
  assert.equal(signedIn?.account.role, 'owner')
  assert.equal(signedIn?.account.githubId, null)
  assert.deepEqual(await accounts.sessionAccount(signedIn!.token), signedIn!.account)
  assert.equal(row('team', 'team')?.owners, 1)
  assert.equal((await accounts.sessionsOf(signedIn!.account.userId, signedIn!.token))[0].ip, FROM.ip)
})

test('a link works once', async () => {
  link()
  assert.ok(await accounts.signInByLink(SECRET, FROM))
  assert.equal(await accounts.signInByLink(SECRET, FROM), null)
  assert.equal(under('session#').length, 1)
})

test('of two browsers with one link at the same moment, one gets in', async () => {
  link()
  next.transaction = () => rows.delete(`signin#${accounts.digest(SECRET)}|link`)
  assert.equal(await accounts.signInByLink(SECRET, FROM), null)
  assert.deepEqual([under('session#').length, under('identity#').length, under('team').length], [0, 0, 0])
})

test('a link past its time, or one nobody made, signs nobody in', async () => {
  link(SECRET, -1)
  assert.equal(await accounts.signInByLink(SECRET, FROM), null)
  assert.equal(await accounts.signInByLink('cd'.repeat(32), FROM), null)
  assert.equal(under('session#').length, 0)
})

test('every link signs in the same person, as an owner again if that was taken away', async () => {
  link()
  const first = await accounts.signInByLink(SECRET, FROM)
  const other = await accounts.signIn(maya, true, FROM)
  await accounts.setRole(first!.account.userId, 'viewer', { userId: other!.account.userId, login: 'maya' })
  assert.equal(row('team', 'team')?.owners, 1)
  link('cd'.repeat(32))
  const again = await accounts.signInByLink('cd'.repeat(32), FROM)
  assert.equal(again?.account.userId, first?.account.userId)
  assert.equal(again?.account.role, 'owner')
  assert.equal(row('team', 'team')?.owners, 2)
})

test('GitHub: an owner of the install and a member come in, a stranger is refused and noted', async () => {
  const owner = await accounts.signIn(maya, true, FROM)
  assert.equal(owner?.account.role, 'owner')
  assert.equal(owner?.account.githubId, 7)
  const noah = { id: 8, login: 'noah', name: null, avatar: null }
  assert.equal(await accounts.signIn(noah, false, FROM), null)
  assert.deepEqual(under('audit#').map((a) => a.action).sort(), ['sign_in', 'sign_in_refused'])
  assert.equal(await accounts.addMember(noah, 'developer', { userId: owner!.account.userId, login: 'maya' }), true)
  assert.equal((await accounts.signIn(noah, false, FROM))?.account.role, 'developer')
  assert.equal(row('team', 'team')?.owners, 1)
})

test('with their GitHub account added, the owner is the same person whichever way they come in', async () => {
  link()
  const first = await accounts.signInByLink(SECRET, FROM)
  const { userId } = first!.account
  const by = { userId, login: 'owner' }
  assert.equal(await accounts.linkGithub(userId, maya, by), true)
  assert.equal(await accounts.linkGithub(userId, maya, by), true, 'twice is as good as once')
  assert.deepEqual((await accounts.sessionAccount(first!.token))?.login, 'maya')
  assert.equal((await accounts.signIn(maya, false, FROM))?.account.userId, userId)
  link('cd'.repeat(32))
  const again = await accounts.signInByLink('cd'.repeat(32), FROM)
  assert.deepEqual([again?.account.userId, again?.account.githubId, again?.account.login], [userId, maya.id, 'maya'])
  assert.equal(row('team', 'team')?.owners, 1)
  // Another account doesn't take its place.
  assert.equal(await accounts.linkGithub(userId, { ...maya, id: 8, login: 'other' }, by), false)
  assert.equal(await accounts.signIn({ ...maya, id: 8, login: 'other' }, false, FROM), null)
})

test('a GitHub account that somebody else here has stays theirs', async () => {
  link()
  const owner = await accounts.signInByLink(SECRET, FROM)
  const by = { userId: owner!.account.userId, login: 'owner' }
  await accounts.addMember(maya, 'member', by)
  assert.equal(await accounts.linkGithub(owner!.account.userId, maya, by), false)
  const signedIn = await accounts.signIn(maya, false, FROM)
  assert.notEqual(signedIn?.account.userId, owner!.account.userId)
  assert.equal(signedIn?.account.role, 'member')
})
