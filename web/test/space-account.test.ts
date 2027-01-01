import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { beforeEach, test } from 'node:test'
import type { SpaceView } from '../src/lib/spaces.ts'
import { next, rows } from './memory-table.ts'
import { handleAccount } from '../src/server/space-account.ts'
import { changeSpace, createSpace, directory, loginEmail } from '../src/server/space-directory.ts'
import { createProject } from '../src/server/space-projects.ts'
import { get, put, transact } from '../src/server/web-table.ts'

const OWNER = 'owner@example.test'
const GUEST = 'guest@example.test'
const old = Date.now() - 1000
const future = Date.now() + 60_000

beforeEach(() => {
  rows.clear()
  next.transaction = next.fail = null
  process.env.ORBIT_DATA = 'sample'
})

async function addLogin(owner: string, agent = 'desktop', expires = future) {
  const loginId = randomUUID()
  const token = (randomUUID() + randomUUID()).replaceAll('-', '')
  const hash = createHash('sha256').update(token).digest('hex')
  const main = { pk: 'workspace-session#' + hash, sk: 'login' }
  const index = { pk: 'workspace-logins#' + owner, sk: 'login#' + loginId }
  await transact([
    put({ ...main, userId: owner, loginId, expires, ttl: Math.floor(expires / 1000) }),
    put({ ...index, loginId, sessionPk: main.pk, created: old, expires, ttl: Math.floor(expires / 1000), agent }),
  ])
  return { loginId, main, index, hash, token }
}

async function setup() {
  const owner = await loginEmail(OWNER)
  await createSpace(owner.id, 'One', 'one')
  await createSpace(owner.id, 'Two', 'two')
  await changeSpace(owner.id, 'one', 'invite', { email: GUEST, role: 'viewer' })
  const guest = await loginEmail(GUEST)
  const view = async (userId: string, slug: string): Promise<SpaceView> => ({
    ...(await directory(userId, slug)),
    projects: [],
    appsDomain: 'apps.example.test',
  })
  const one = await view(owner.id, 'one')
  const two = await view(owner.id, 'two')
  const first = await createProject(owner.id, one.current!, 'api')
  const foreign = await createProject(owner.id, two.current!, 'api')
  return { owner, guest, one, two, first, foreign, view }
}

test('only active personal sessions are listed and no keys or raw user agents escape', async () => {
  const { guest, owner, one, two, first } = await setup()
  const current = await addLogin(owner.id, 'mobile')
  const other = await addLogin(owner.id, 'raw-agent-secret')
  const someoneElse = await addLogin(guest.id)
  await addLogin(owner.id, 'desktop', old - 100)
  // An index that points at a different user's primary record is not a usable login.
  await transact([
    put({
      pk: current.index.pk,
      sk: 'login#' + someoneElse.loginId,
      loginId: someoneElse.loginId,
      sessionPk: someoneElse.main.pk,
      created: old,
      expires: future,
    }),
  ])
  const out = await handleAccount(one, { op: 'view', id: first.id, userId: guest.id }, current.loginId)
  assert.ok('sessions' in out && out.sessions)
  assert.deepEqual(out.profile, { name: 'owner', email: OWNER })
  assert.deepEqual(
    out.sessions.map(({ id, device, current }) => ({ id, device, current })),
    [
      { id: current.loginId, device: 'mobile', current: true },
      { id: other.loginId, device: 'other', current: false },
    ],
  )
  assert.deepEqual(await handleAccount(two, { op: 'view' }, current.loginId), out)
  const json = JSON.stringify(out)
  for (const secret of [
    current.token,
    other.token,
    current.hash,
    other.hash,
    someoneElse.hash,
    'raw-agent-secret',
    'sessionPk',
    'workspace-session#',
    GUEST,
    '"spaces"',
  ]) {
    assert.ok(!json.includes(secret), secret)
  }
})

test('revoking others deletes both rows and always keeps the active and other users’ sessions', async () => {
  const { owner, guest, one } = await setup()
  const active = await addLogin(owner.id)
  const other = await addLogin(owner.id)
  const guestSession = await addLogin(guest.id)
  assert.deepEqual(await handleAccount(one, { op: 'revokeOthers', activeLoginId: other.loginId }, active.loginId), { revoked: 1 })
  assert.equal(await get(other.main), null)
  assert.equal(await get(other.index), null)
  assert.ok(await get(active.main))
  assert.ok(await get(active.index))
  assert.ok(await get(guestSession.main))
  assert.ok(await get(guestSession.index))
  assert.deepEqual(await handleAccount(one, { op: 'revokeOthers' }, active.loginId), { revoked: 0 })
})

test('project checks, active-session checks and member revocation fail closed', async () => {
  const { owner, guest, one, foreign, view } = await setup()
  const active = await addLogin(guest.id)
  const membership = await view(guest.id, 'one')
  const stale = { ...membership, projects: [foreign] }
  await assert.rejects(handleAccount(stale, { op: 'view', id: foreign.id }, active.loginId), { message: 'not_found' })
  await assert.rejects(handleAccount(membership, { op: 'view', slug: 'two' }, active.loginId), { message: 'forbidden' })
  await assert.rejects(handleAccount(membership, { op: 'view', id: 'api' }, active.loginId), { message: 'invalid_request' })
  await assert.rejects(handleAccount(membership, { op: 'view' }, ''), { message: 'unavailable' })
  const other = await addLogin(owner.id)
  await assert.rejects(handleAccount(one, { op: 'view' }, active.loginId), { message: 'unavailable' })
  const member = membership.members.find((row) => row.email === GUEST)!
  await changeSpace(owner.id, 'one', 'remove', { id: member.id })
  await assert.rejects(handleAccount(membership, { op: 'rename', name: 'No access' }, active.loginId), { message: 'forbidden' })
  assert.ok(await get(other.main))
})

test('display name changes only the caller’s account, including for a viewer', async () => {
  const { guest, owner, first, view } = await setup()
  const active = await addLogin(guest.id)
  const access = await view(guest.id, 'one')
  await assert.rejects(handleAccount(access, { op: 'rename', name: '' }, active.loginId), { message: 'invalid_request' })
  await assert.rejects(handleAccount(access, { op: 'rename', name: 'bad\nname' }, active.loginId), { message: 'invalid_request' })
  assert.deepEqual(
    await handleAccount(
      access,
      {
        op: 'rename',
        name: '  小林  ',
        id: first.id,
        userId: owner.id,
        email: OWNER,
        admin: true,
      },
      active.loginId,
    ),
    { name: '小林' },
  )
  const reloaded = await view(guest.id, 'one')
  assert.equal(reloaded.user.name, '小林')
  assert.equal(reloaded.user.email, GUEST)
  assert.equal(reloaded.user.admin, false)
  assert.equal((await view(owner.id, 'one')).user.name, 'owner')
})

test('losing the active login during bulk revocation leaves other records untouched', async () => {
  const { owner, one } = await setup()
  const active = await addLogin(owner.id)
  const other = await addLogin(owner.id)
  // Let the preflight transaction pass, then remove the active primary before the batch.
  next.transaction = () => {
    next.transaction = () => {
      rows.delete(`${active.main.pk}|${active.main.sk}`)
    }
  }
  await assert.rejects(handleAccount(one, { op: 'revokeOthers' }, active.loginId), { message: 'forbidden' })
  assert.ok(await get(other.index))
  assert.ok(await get(other.main))
})

test('spaceApi forwards the active indexed login and revoked cookies no longer work', async () => {
  const { owner } = await setup()
  const active = await addLogin(owner.id, 'iOS')
  const other = await addLogin(owner.id)
  const previous = process.env.ORBIT_PREVIEW_MAIL
  process.env.ORBIT_PREVIEW_MAIL = '1'
  try {
    const { spaceApi } = await import('../src/server/space-api.ts')
    const host = '127.0.0.1:3141'
    const origin = 'http://' + host
    const request = (token: string, op: string) =>
      spaceApi(
        new Request(origin + '/api/spaces', {
          method: 'POST',
          headers: { host, origin, cookie: 'orbit_space=' + token, 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'account', slug: 'one', op }),
        }),
      )
    const response = await request(active.token, 'view')
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.sessions[0].id, active.loginId)
    assert.equal(result.sessions[0].device, 'mobile')
    assert.deepEqual(await (await request(active.token, 'revokeOthers')).json(), { revoked: 1 })
    assert.equal((await request(other.token, 'view')).status, 401)
    assert.equal((await request(active.token, 'view')).status, 200)
  } finally {
    if (previous === undefined) delete process.env.ORBIT_PREVIEW_MAIL
    else process.env.ORBIT_PREVIEW_MAIL = previous
  }
})
