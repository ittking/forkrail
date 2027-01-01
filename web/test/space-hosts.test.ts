import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { next, rows } from './memory-table.ts'

import type { SpaceView } from '../src/lib/spaces.ts'
import { changeSpace, createSpace, directory, loginEmail, spaceMembershipCheck } from '../src/server/space-directory.ts'
import { bindDefaultProjectHost, handleHosts, withProjectHostDeletion, type SpaceHostsResult } from '../src/server/space-hosts.ts'
import {
  createProject,
  deleteProject,
  domainChange,
  nativeProjectHost,
  saveDomainRegistry,
  workspaceDomainRegistry,
} from '../src/server/space-projects.ts'
import { appsDomain } from '../src/server/site.ts'
import type { ControlRequest, ControlResult, DomainView } from '../src/server/control.ts'
import { get, transact } from '../src/server/web-table.ts'

const email = 'owner@example.test'
beforeEach(() => {
  rows.clear()
  next.transaction = next.fail = null
  process.env.ORBIT_ADMIN_EMAIL = email
  process.env.ORBIT_DATA = 'sample'
  process.env.ORBIT_SPACES = '1'
  delete process.env.ORBIT_REGISTRATION
  delete process.env.ORBIT_SPACE_CREATE
})

async function viewFor(id: string, slug: string): Promise<SpaceView> {
  return { ...(await directory(id, slug)), appsDomain, projects: [] }
}

async function setup() {
  const owner = await loginEmail(email)
  await createSpace(owner.id, 'First', 'first')
  await createSpace(owner.id, 'Second', 'second')
  const first = await viewFor(owner.id, 'first')
  const second = await viewFor(owner.id, 'second')
  const a = await createProject(owner.id, first.current!, 'store')
  const b = await createProject(owner.id, second.current!, 'store')
  return { owner, first, second, a, b }
}

const list = async (view: SpaceView, id?: string) => (await handleHosts(view, { op: 'list', id })) as SpaceHostsResult

test('preview issues a TXT record, simulates verification, and removes the alias', async () => {
  const { first, a } = await setup()
  const initial = await list(first)
  assert.equal(initial.preview, true)
  assert.equal(initial.canManage, true)
  assert.deepEqual(initial.projects, [
    {
      id: a.id,
      name: a.name,
      defaultHost: a.host,
      customHost: null,
      pending: null,
    },
  ])
  const add = await handleHosts(first, {
    op: 'add',
    id: a.id,
    domain: ' SHOP.FIRST.TEST. ',
  })
  assert.ok('record' in add)
  assert.equal(add.record, '_orbit.shop.first.test')
  assert.match(add.value, /^orbit-verification=[a-f0-9]{48}$/)
  assert.deepEqual((await list(first, a.id)).projects[0].pending, add)
  await handleHosts(first, { op: 'verify', id: a.id })
  assert.equal((await list(first, a.id)).projects[0].customHost, 'shop.first.test')
  assert.equal((await list(first, a.id)).projects[0].pending, null)
  await handleHosts(first, { op: 'remove', id: a.id })
  assert.deepEqual((await list(first)).projects, initial.projects)
})

test('IDs are scoped to the real workspace and roles cannot be forged in the view', async () => {
  const { first, owner, a, b } = await setup()
  await assert.rejects(list(first, b.id), { message: 'not_found' })
  await assert.rejects(
    handleHosts(first, {
      op: 'add',
      id: b.id,
      domain: 'shop.test',
      slug: 'second',
    }),
    { message: 'not_found' },
  )
  await assert.rejects(handleHosts(first, { op: 'verify', id: a.id, domain: 'shop.test' }), { message: 'invalid_request' })
  await assert.rejects(handleHosts(first, { op: 'add', id: a.id, domain: 'https://shop.test/' }), { message: 'invalid_request' })
  await handleHosts(first, { op: 'add', id: a.id, domain: 'shop.test' })
  await changeSpace(owner.id, 'first', 'invite', {
    email: 'viewer@example.test',
    role: 'viewer',
  })
  const viewer = await loginEmail('viewer@example.test')
  const limited = await viewFor(viewer.id, 'first')
  assert.equal((await list(limited)).canManage, false)
  assert.equal((await list(limited)).projects[0].pending, null)
  await assert.rejects(handleHosts({ ...limited, current: { ...limited.current!, role: 'owner' } }, { op: 'remove', id: a.id }), {
    message: 'forbidden',
  })
  await assert.rejects(
    list({
      ...first,
      current: { ...first.current!, id: limited.current!.id + '-other' },
    }),
    { message: 'forbidden' },
  )
})

test('competing aliases and workspace roots cannot both claim overlapping names', async () => {
  const { first, second, owner, a, b } = await setup()
  await handleHosts(first, { op: 'add', id: a.id, domain: 'conflict.test' })
  await handleHosts(second, {
    op: 'add',
    id: b.id,
    domain: 'shop.conflict.test',
  })
  const race = await Promise.allSettled([handleHosts(first, { op: 'verify', id: a.id }), handleHosts(second, { op: 'verify', id: b.id })])
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(race.find((r) => r.status === 'rejected')?.reason.message, 'conflict')
  await assert.rejects(domainChange(owner.id, first.current!, 'conflict.test', false), { message: 'domain_taken' })
  await domainChange(owner.id, first.current!, 'default.test', false)
  await domainChange(owner.id, first.current!, undefined, true)
  assert.equal((await list(first)).projects[0].defaultHost, 'store.default.test')
  await assert.rejects(handleHosts(second, { op: 'add', id: b.id, domain: 'sub.default.test' }), { message: 'conflict' })
})

test('revocation during a domain write stops the transaction', async () => {
  const { first, owner, a } = await setup()
  await changeSpace(owner.id, 'first', 'invite', {
    email: 'admin@example.test',
    role: 'admin',
  })
  const admin = await loginEmail('admin@example.test')
  const adminView = await viewFor(admin.id, 'first')
  await handleHosts(adminView, { op: 'add', id: a.id, domain: 'race.test' })
  const membership = (await spaceMembershipCheck(admin.id, 'first')).ConditionCheck!.Key!
  next.transaction = () => {
    rows.delete(membership.pk.S + '|' + membership.sk.S)
  }
  await assert.rejects(handleHosts(adminView, { op: 'verify', id: a.id }), {
    message: 'forbidden',
  })
  const [project] = (await list(first, a.id)).projects
  assert.equal(project.customHost, null)
  assert.equal(project.pending?.domain, 'race.test')
})

test('deleting a preview project releases its alias; samples outside preview cannot mutate', async () => {
  const { first, second, owner, a, b } = await setup()
  await handleHosts(first, { op: 'add', id: a.id, domain: 'reusable.test' })
  await handleHosts(first, { op: 'verify', id: a.id })
  await deleteProject(owner.id, first.current!, a.id)
  await assert.rejects(list(first, a.id), { message: 'not_found' })
  await handleHosts(second, { op: 'add', id: b.id, domain: 'reusable.test' })
  delete process.env.ORBIT_SPACES
  const live = await list(second, b.id)
  assert.equal(live.preview, false)
  assert.equal(live.canManage, false)
  assert.equal(live.projects[0].pending, null)
  for (const op of ['add', 'verify', 'remove']) {
    await assert.rejects(handleHosts(second, { op, id: b.id, domain: 'reusable.test' }), { message: 'unavailable' })
  }
})

function nativeStub(uid: string) {
  const registry = new Map<string, DomainView>()
  const calls: Record<string, unknown>[] = []
  const txt = new Map<string, string[][]>()
  let down = false
  let loseResponse = false
  return {
    registry,
    calls,
    txt,
    outage(value: boolean) {
      down = value
    },
    dropResponse() {
      loseResponse = true
    },
    io: {
      async resolveTxt(name: string) {
        return txt.get(name) ?? []
      },
      async control<T>(request: ControlRequest, actor: string): Promise<ControlResult<T>> {
        assert.equal(actor, 'workspace:' + uid)
        const q = request as unknown as Record<string, unknown>
        assert.equal(q.action, 'domains')
        calls.push(q)
        const domain = String(q.domain)
        const project = String(q.project)
        if (q.op === 'list') {
          assert.match(project, /^prj-[a-f0-9]{32}$/)
          return {
            ok: true,
            result: {
              domains: [...registry.values()].filter((d) => d.project === project),
            } as T,
          }
        }
        if (q.op === 'remove_expected') {
          assert.match(String(q.expected_project), /^prj-[a-f0-9]{32}$/)
          if (registry.get(domain)?.project === q.expected_project) registry.delete(domain)
          return { ok: true, result: { ok: true } as T }
        }
        assert.equal(q.op, 'add')
        assert.match(project, /^prj-[a-f0-9]{32}$/)
        if (down) return { ok: false, error: 'private native detail' }
        const previous = registry.get(domain)
        if (previous)
          return {
            ok: false,
            code: 'conflict',
            error: 'previous private owner',
          }
        const entry: DomainView = {
          name: domain,
          project,
          serves: 'a1b2c3d4',
          has_certificate: false,
          records: [
            {
              type: 'A',
              fqdn: domain,
              name: '@',
              value: '192.0.2.1',
              purpose: 'serve',
              required: true,
            },
          ],
          certificate: {
            state: 'pending',
            checked_at: '',
            error: 'private detail',
          },
        }
        registry.set(domain, entry)
        if (loseResponse) {
          loseResponse = false
          throw Error('lost response')
        }
        return { ok: true, result: entry as T }
      },
    },
  }
}

test('live binding checks split TXT, retries a lost response, and returns only public routing details', async () => {
  const { owner, first, a, b } = await setup()
  delete process.env.ORBIT_DATA
  const native = nativeStub(owner.id)
  const run = (op: string, data = {}) => handleHosts(first, { op, id: a.id, ...data }, native.io)
  const challenge = await run('add', { domain: 'store.example.net' })
  assert.ok('record' in challenge)
  native.txt.set(challenge.record, [['wrong']])
  await assert.rejects(run('verify'), { message: 'invalid_request' })
  await assert.rejects(run('add', { id: b.id, domain: 'foreign.example.net' }), { message: 'not_found' })
  assert.equal(native.calls.length, 0)
  native.txt.set(challenge.record, [[challenge.value.slice(0, 20), challenge.value.slice(20)]])
  native.dropResponse()
  await assert.rejects(run('verify'), { message: 'unavailable' })
  const pending = ((await run('list')) as SpaceHostsResult).projects[0]
  assert.equal(pending.customHost, null)
  assert.equal(pending.provisioning, true)
  assert.equal(pending.defaultHost, nativeProjectHost(a.id))
  await run('verify')
  const state = ((await run('list')) as SpaceHostsResult).projects[0]
  assert.equal(state.customHost, challenge.domain)
  assert.equal(state.customRouting?.serving, true)
  assert.equal(state.customRouting?.certificate, 'pending')
  assert.equal(state.customRouting?.records[0].value, '192.0.2.1')
  assert.doesNotMatch(JSON.stringify(state), /private detail/)
  assert.equal(state.pending, null)
  await run('remove')
  assert.equal(native.registry.has(challenge.domain), false)
  assert.equal(((await run('list')) as SpaceHostsResult).projects[0].customHost, null)
})

test('native conflict is sanitized and conditional removal leaves a foreign route intact', async () => {
  const { owner, first, a, b } = await setup()
  delete process.env.ORBIT_DATA
  const native = nativeStub(owner.id)
  const run = (op: string, data = {}) => handleHosts(first, { op, id: a.id, ...data }, native.io)
  const challenge = await run('add', { domain: 'store.example.net' })
  assert.ok('record' in challenge)
  native.registry.set(challenge.domain, {
    name: challenge.domain,
    project: b.id,
    records: [],
    has_certificate: false,
  })
  native.txt.set(challenge.record, [[challenge.value]])
  await assert.rejects(run('verify'), { message: 'conflict' })
  await run('remove')
  assert.equal(native.registry.get(challenge.domain)?.project, b.id)
  assert.equal(native.calls.at(-1)?.expected_project, a.id)
  assert.equal(((await run('list')) as SpaceHostsResult).projects[0].customHost, null)
})

test('default host uses native production address or binds a verified workspace root and can retry', async () => {
  const { owner, first, a, b } = await setup()
  delete process.env.ORBIT_DATA
  const native = nativeStub(owner.id)
  assert.equal(await bindDefaultProjectHost(first, a.id, native.io), nativeProjectHost(a.id))
  assert.equal(native.calls.length, 0)
  await assert.rejects(bindDefaultProjectHost(first, b.id, native.io), {
    message: 'not_found',
  })
  await transact([saveDomainRegistry(await get(workspaceDomainRegistry), { [first.current!.id]: 'root.example.net' }, {})])
  native.outage(true)
  await assert.rejects(bindDefaultProjectHost(first, a.id, native.io), {
    message: 'unavailable',
  })
  await assert.rejects(domainChange(owner.id, first.current!, '', false), {
    message: 'conflict',
  })
  native.outage(false)
  await handleHosts(first, { op: 'bindDefault', id: a.id }, native.io)
  assert.equal(native.registry.get('store.root.example.net')?.project, a.id)
  await handleHosts(first, { op: 'removeDefault', id: a.id }, native.io)
  assert.equal(native.registry.has('store.root.example.net'), false)
  await domainChange(owner.id, first.current!, '', false)
})

test('membership revoked during real TXT lookup prevents a native write', async () => {
  const { owner, first, a } = await setup()
  await changeSpace(owner.id, 'first', 'invite', {
    email: 'admin@example.test',
    role: 'admin',
  })
  const admin = await loginEmail('admin@example.test')
  const view = await viewFor(admin.id, 'first')
  delete process.env.ORBIT_DATA
  const native = nativeStub(admin.id)
  const challenge = await handleHosts(view, { op: 'add', id: a.id, domain: 'store.example.net' }, native.io)
  assert.ok('record' in challenge)
  const membership = (await spaceMembershipCheck(admin.id, 'first')).ConditionCheck!.Key!
  await assert.rejects(
    handleHosts(
      view,
      { op: 'verify', id: a.id },
      {
        ...native.io,
        async resolveTxt() {
          rows.delete(membership.pk.S + '|' + membership.sk.S)
          return [[challenge.value]]
        },
      },
    ),
    { message: 'forbidden' },
  )
  assert.equal(native.calls.length, 0)
  assert.equal((await list(first, a.id)).projects[0].customHost, null)
})

test('a simultaneous unbind cannot overtake a native bind', async () => {
  const { owner, first, a } = await setup()
  delete process.env.ORBIT_DATA
  const native = nativeStub(owner.id)
  const challenge = await handleHosts(first, { op: 'add', id: a.id, domain: 'store.example.net' }, native.io)
  assert.ok('record' in challenge)
  native.txt.set(challenge.record, [[challenge.value]])
  let signalReached!: () => void
  let signalResume!: () => void
  const reached = new Promise<void>((resolve) => {
    signalReached = resolve
  })
  const resume = new Promise<void>((resolve) => {
    signalResume = resolve
  })
  const binding = handleHosts(
    first,
    { op: 'verify', id: a.id },
    {
      ...native.io,
      async control<T>(request: ControlRequest, actor: string) {
        signalReached()
        await resume
        return native.io.control<T>(request, actor)
      },
    },
  )
  await reached
  try {
    await assert.rejects(handleHosts(first, { op: 'remove', id: a.id }, native.io), { message: 'conflict' })
    assert.equal(native.calls.length, 0)
    await assert.rejects(
      withProjectHostDeletion(first, a.id, async () => assert.fail('active bind must prevent deletion')),
      { message: 'conflict' },
    )
  } finally {
    signalResume()
    await binding
  }
  await handleHosts(first, { op: 'remove', id: a.id }, native.io)
  assert.equal(native.registry.has(challenge.domain), false)
  await withProjectHostDeletion(first, a.id, () => deleteProject(owner.id, first.current!, a.id))
})
