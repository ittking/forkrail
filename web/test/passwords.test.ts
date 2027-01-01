// npm test
//
// Signing in with a name and a password on a server of one's own, and people there without a GitHub
// account (src/server/accounts.ts): an owner adds them by a name and sends a link, they choose a
// password, and guesses run out. The table is one in memory.

import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'

import { row, rows, seed, under } from './memory-table.ts'

const accounts = await import('../src/server/accounts.ts')

const FROM = { ip: '203.0.113.7', agent: 'a test' }
const GOOD = 'correct horse battery'
const by = { userId: 1, login: 'owner' }
const later = () => Date.now() + 60_000

/** The server's owner, signed in with root's link. */
async function owner() {
  seed({ pk: `signin#${accounts.digest('ab'.repeat(32))}`, sk: 'link', created: Date.now(), expires: later() })
  return (await accounts.signInByLink('ab'.repeat(32), FROM))!.account
}

beforeEach(() => rows.clear())

test('the owner of the server signs in with the password they chose', async () => {
  const { userId } = await owner()
  assert.equal(await accounts.anyPasswords(), false)
  assert.deepEqual(await accounts.passwordOf(userId), { name: null, set: false })
  assert.equal(await accounts.setPassword(userId, 'Ada', GOOD, by), true)
  assert.equal(await accounts.anyPasswords(), true)
  assert.deepEqual(await accounts.passwordOf(userId), { name: 'Ada', set: true })
  const signedIn = await accounts.signInByPassword('ada', GOOD, FROM)
  assert.ok(typeof signedIn === 'object')
  assert.deepEqual([signedIn.account.userId, signedIn.account.login, signedIn.account.role], [userId, 'Ada', 'owner'])
  assert.deepEqual(await accounts.sessionAccount(signedIn.token), signedIn.account)
  assert.equal((await accounts.sessionStart(signedIn.token))?.how, 'password')
  assert.equal(JSON.stringify([...rows.values()]).includes(GOOD), false, 'the password itself is nowhere')
})

test('a wrong password, a name nobody has and an old password are refused alike', async () => {
  const { userId } = await owner()
  await accounts.setPassword(userId, 'ada', GOOD, by)
  assert.equal(await accounts.signInByPassword('ada', 'wrong horse battery', FROM), 'wrong')
  assert.equal(await accounts.signInByPassword('grace', GOOD, FROM), 'wrong')
  await accounts.setPassword(userId, 'ada', 'another good password', by)
  assert.equal(await accounts.signInByPassword('ada', GOOD, FROM), 'wrong')
  assert.equal(await accounts.knowsPassword(userId, GOOD), false)
  assert.equal(await accounts.knowsPassword(userId, 'another good password'), true)
})

test('guesses run out for an address, the right one too, and not for another address', async () => {
  const { userId } = await owner()
  await accounts.setPassword(userId, 'ada', GOOD, by)
  const all = await Promise.all(Array.from({ length: 14 }, () => accounts.signInByPassword('ada', 'a wrong password', FROM)))
  assert.equal(all.filter((r) => r === 'wrong').length, 10)
  assert.equal(await accounts.signInByPassword('ada', GOOD, FROM), 'tries')
  assert.equal(typeof (await accounts.signInByPassword('ada', GOOD, { ...FROM, ip: '203.0.113.8' })), 'object')
})

test('a name is one person’s, whatever its capitals, and free again once they take another', async () => {
  const { userId } = await owner()
  await accounts.setPassword(userId, 'ada', GOOD, by)
  const grace = (await accounts.addPerson('grace', 'member', by))!
  assert.equal(await accounts.addPerson('ADA', 'member', by), null)
  assert.equal(await accounts.setPassword(grace, 'Ada', GOOD, by), false)
  assert.equal(await accounts.setPassword(userId, 'lovelace', GOOD, by), true)
  assert.equal(await accounts.setPassword(grace, 'Ada', 'graces own password', by), true)
  const signedIn = await accounts.signInByPassword('ada', 'graces own password', FROM)
  assert.ok(typeof signedIn === 'object')
  assert.equal(signedIn.account.userId, grace)
  assert.equal(await accounts.signInByPassword('grace', 'graces own password', FROM), 'wrong')
})

test('someone added by a name comes in once with their link, with their role, until they’re removed', async () => {
  const { userId } = await owner()
  const id = (await accounts.addPerson('maya@example.com', 'developer', by))!
  assert.deepEqual((await accounts.members()).map((m) => [m.login, m.role, m.lastSeenAt === null]), [['owner', 'owner', false], ['maya@example.com', 'developer', true]])
  const link = await accounts.makeLink(id, later(), by)
  const signedIn = await accounts.signInByLink(link, FROM)
  assert.deepEqual([signedIn?.account.userId, signedIn?.account.role, signedIn?.account.githubId], [id, 'developer', null])
  assert.equal(await accounts.signInByLink(link, FROM), null, 'used')
  assert.equal(row('team', 'team')?.owners, 1)
  // The server's own link is still its owner's.
  assert.equal((await owner()).userId, userId)

  await accounts.setPassword(id, 'maya@example.com', GOOD, by)
  const another = await accounts.makeLink(id, later(), by)
  await accounts.removeMember(id, by)
  assert.equal(await accounts.signInByLink(another, FROM), null)
  assert.equal(await accounts.signInByPassword('maya@example.com', GOOD, FROM), 'wrong')
  await assert.rejects(accounts.makeLink(id, later(), by))
  assert.equal(under('session#').filter((s) => s.uid === id).length, 0)

  // Back again under the same name, as someone new: the old password isn't theirs.
  const again = (await accounts.addPerson('maya@example.com', 'member', by))!
  assert.notEqual(again, id)
  assert.equal(await accounts.signInByPassword('maya@example.com', GOOD, FROM), 'wrong')
  assert.equal((await accounts.signInByLink(await accounts.makeLink(again, later(), by), FROM))?.account.role, 'member')
})

test('a link past its time lets nobody in', async () => {
  await owner()
  const id = (await accounts.addPerson('maya', 'member', by))!
  assert.equal(await accounts.signInByLink(await accounts.makeLink(id, Date.now() - 1, by), FROM), null)
})

test('names are plain', () => {
  for (const good of ['ada', 'ada-l', 'ada.l@example.com', 'A1']) assert.equal(accounts.validName(good), true, good)
  for (const bad of ['', '-ada', 'ada l', 'ada#1', 'ada/1', 'é', 'a'.repeat(65)]) assert.equal(accounts.validName(bad), false, bad)
})
