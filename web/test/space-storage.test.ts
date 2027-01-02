import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { SPACE_FILE_UPLOAD_BYTES, SPACE_FILE_UPLOAD_PATH_LENGTH } from '../src/lib/space-storage-limits.ts'
import type { SpaceView } from '../src/lib/spaces.ts'

Object.assign(process.env, {
  ORBIT_DATA: 'sample',
  ORBIT_SPACES: '1',
  ORBIT_REGISTRATION: 'open',
  ORBIT_SPACE_CREATE: 'open',
})
const { createSpace, directory, loginEmail } = await import('../src/server/space-directory.ts')
const { createProject } = await import('../src/server/space-projects.ts')
const { next, rows, seed, under } = await import('../src/server/preview-table.ts')
const { handleStorage } = await import('../src/server/space-storage.ts')

async function setup(slug: string) {
  const user = await loginEmail(slug + '@example.test')
  await createSpace(user.id, slug, slug)
  const dir = await directory(user.id, slug)
  const project = await createProject(user.id, dir.current!, 'api')
  const view: SpaceView = {
    ...dir,
    projects: [project],
    appsDomain: 'apps.example.test',
  }
  const call = (op: string, extra = {}) => handleStorage(view, { slug, op, id: project.id, ...extra })
  return { view, project, call }
}

test('scopes inventory, details and writes by internal project ID', async () => {
  rows.clear()
  const a = await setup('storage-a')
  const b = await setup('storage-b')
  const info = await a.call('create', {
    kind: 'database',
    setting: 'postgres',
    name: 'test',
  })
  assert.ok('id' in info && 'setting' in info && 'revision' in info)
  assert.equal(info.setting, 'postgres')
  assert.deepEqual(await a.call('list'), {
    preview: true,
    available: true,
    resources: [info],
  })
  assert.deepEqual(await b.call('list', { id: undefined }), {
    preview: true,
    available: true,
    resources: [],
  })
  await assert.rejects(b.call('list', { id: a.project.id }), {
    message: 'not_found',
  })
  await assert.rejects(b.call('detail', { resource: info.id }), {
    message: 'not_found',
  })
  await assert.rejects(
    b.call('create', {
      slug: 'storage-a',
      id: a.project.id,
      kind: 'database',
      setting: 'postgres',
      name: 'test',
    }),
    {
      message: 'forbidden',
    },
  )

  // Ownership is re-read from the table. A forged project in a previously loaded view is ignored.
  await assert.rejects(handleStorage({ ...b.view, projects: [a.project] }, { op: 'list', id: a.project.id }), { message: 'not_found' })
  const member = under('spaces-space#storage-a').find((row) => row.sk.startsWith('member#'))!
  seed({ ...member, pk: member.pk, sk: member.sk, role: 'viewer' })
  await assert.rejects(a.call('delete', { resource: info.id, revision: info.revision }), { message: 'forbidden' })
  assert.ok('entries' in (await a.call('detail', { resource: info.id })))
})

test('preview entries can be edited, validated and downloaded without credentials', async () => {
  rows.clear()
  const { call } = await setup('storage-demo')
  const edge = await call('create', {
    kind: 'edge-config',
    setting: 'json',
    name: 'flags',
    token: 'never-returned',
  })
  assert.ok('id' in edge)
  assert.ok(!JSON.stringify(edge).includes('never-returned'))
  await assert.rejects(
    call('set_item', {
      resource: edge.id,
      revision: 1,
      entry: 'flag',
      value: '{',
    }),
    { message: 'invalid_request' },
  )
  await call('set_item', {
    resource: edge.id,
    revision: 1,
    entry: 'flag',
    value: '{"enabled":true}',
  })
  await assert.rejects(call('rename', { resource: edge.id, revision: 1, name: 'old-version' }), { message: 'conflict' })
  const detail = await call('detail', { resource: edge.id })
  assert.ok('entries' in detail)
  assert.deepEqual(detail.entries, [{ name: 'flag', bytes: 16, value: '{"enabled":true}' }])

  const files = await call('create', {
    kind: 'files',
    setting: 'private',
    name: 'assets',
  })
  assert.ok('id' in files)
  const base64 = Buffer.from('hello').toString('base64')
  await assert.rejects(
    call('upload', {
      resource: files.id,
      revision: 1,
      entry: '../private',
      value: base64,
    }),
    { message: 'invalid_request' },
  )
  await assert.rejects(
    call('upload', {
      resource: files.id,
      revision: 1,
      entry: 'large.txt',
      value: Buffer.alloc(4097).toString('base64'),
    }),
    {
      message: 'invalid_request',
    },
  )
  await call('upload', {
    resource: files.id,
    revision: 1,
    entry: 'assets/test.txt',
    value: base64,
  })
  const fileDetail = await call('detail', { resource: files.id })
  assert.ok('entries' in fileDetail)
  assert.deepEqual(fileDetail.entries, [{ name: 'assets/test.txt', bytes: 5 }])
  assert.deepEqual(await call('download', { resource: files.id, entry: 'assets/test.txt' }), { name: 'assets/test.txt', base64 })
  await call('remove_file', {
    resource: files.id,
    entry: 'assets/test.txt',
    revision: 2,
  })
  await assert.rejects(call('download', { resource: files.id, entry: 'assets/test.txt' }), { message: 'not_found' })
})

test('transactions reject concurrent membership or project changes', async () => {
  rows.clear()
  const { call } = await setup('storage-race')
  const member = under('spaces-space#storage-race').find((row) => row.sk.startsWith('member#'))!
  next.transaction = () => seed({ ...member, pk: member.pk, sk: member.sk, pending: true })
  const input = { kind: 'files', setting: 'private', name: 'demo' }
  await assert.rejects(call('create', input), { message: 'forbidden' })
  assert.equal(under('workspace-storage#').length, 0)
  seed({ ...member, pk: member.pk, sk: member.sk })
  const project = under('workspace-projects#')[0]
  next.transaction = () => {
    rows.delete(`${project.pk}|${project.sk}`)
  }
  await assert.rejects(call('create', input), { message: 'not_found' })
  assert.equal(under('workspace-storage#').length, 0)
})

test('maximum valid upload fits browser and bearer JSON limits in UTF-8', () => {
  const body = JSON.stringify({
    action: 'storage',
    op: 'upload',
    id: 'prj-' + 'a'.repeat(32),
    resource: 'st-' + 'b'.repeat(32),
    slug: 'w'.repeat(40),
    revision: Number.MAX_SAFE_INTEGER,
    entry: '文'.repeat(SPACE_FILE_UPLOAD_PATH_LENGTH),
    value: Buffer.alloc(SPACE_FILE_UPLOAD_BYTES).toString('base64'),
    locale: 'zh-CN',
  })
  assert.equal(JSON.parse(body).value.length, 5464)
  assert.ok(Buffer.byteLength(body) <= 8192)
})

test('live storage uses only project-bound native resources and local transports', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict'
    import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
    import { LambdaClient } from '@aws-sdk/client-lambda'
    import { SSMClient } from '@aws-sdk/client-ssm'
    import { SPACE_FILE_DOWNLOAD_BYTES } from './src/lib/space-storage-limits.ts'
    import { createHmac } from 'node:crypto'
    import http from 'node:http'
    import net from 'node:net'
    import { syncBuiltinESMExports } from 'node:module'
    import { EventEmitter } from 'node:events'
    import { Readable } from 'node:stream'
    import { send, under, next, seed } from './src/server/preview-table.ts'
    import { createSpace, directory, loginEmail } from './src/server/space-directory.ts'
    import { createProject } from './src/server/space-projects.ts'
    import { handleStorage } from './src/server/space-storage.ts'
    DynamoDBClient.prototype.send = send
    net.Socket.prototype.connect = () => assert.fail('Do not open sockets in storage tests')
    const requests = []
    const native = new Map()
    const patterns = { databases: 'd' + 'a'.repeat(15), files: 's' + 'b'.repeat(16), edge_config: 'ecfg_' + 'c'.repeat(26) }
    let onGet
    let onConnect
    LambdaClient.prototype.send = async function (cmd) {
      assert.equal(await this.config.endpoint().then((e) => e.hostname), '127.0.0.1')
      const r = JSON.parse(Buffer.from(cmd.input.Payload).toString())
      requests.push(r)
      let result = {}
      if (r.op === 'create') {
        result = { ...r, id: patterns[r.action], projects: [], items: {}, url: 'https://storage.example.test/' + patterns[r.action], token: 'never-returned' }
        native.set(result.id, result)
      } else {
        const row = native.get(r.id)
        assert.ok(row, 'control must only get IDs it created')
        switch (r.op) {
          case 'get':
            onGet?.()
            onGet = undefined
            result = { ...row, stats: { bytes: 42 }, shown: 'never-returned' }
            break
          case 'browse':
            result = { blobs: [{ pathname: 'nested/test.txt', size: 42, url: 'never-returned' }], hasMore: true }
            break
          case 'connect':
            await onConnect?.()
            row.projects = [{ project: r.project, env: 'never-returned' }]
            break
          case 'patch':
            for (const change of r.items) row.items[change.key] = change.value
            break
          case 'upload_token':
            result = { apiUrl: 'https://storage.example.test/_api', pathname: r.pathname, access: 'private', token: 'vercel_blob_client_' + patterns.files + '_stubgrant' }
            break
          case 'delete':
            native.delete(r.id)
            result = { deleted: true }
            break
          case 'delete_files':
            assert.deepEqual(r.urls, ['https://storage.example.test/' + patterns.files + '/nested/test.txt'])
            break
          default:
            assert.fail('Unexpected storage operation: ' + r.op)
        }
      }
      return { Payload: Buffer.from(JSON.stringify({ ok: true, result })) }
    }
    const key = 'ab'.repeat(32)
    let secretReads = 0
    SSMClient.prototype.send = async function (cmd) {
      assert.equal((await this.config.endpoint()).hostname, '127.0.0.1')
      assert.deepEqual(cmd.input, { Name: '/orbit/files/token-key', WithDecryption: true })
      secretReads++
      return { Parameter: { Value: key } }
    }
    let uploads = 0
    let downloads = 0
    let downloadResponse = () => ({ status: 200, length: '5', chunks: [Buffer.from('hello')] })
    http.request = (options, cb) => {
      assert.equal(options.hostname, '198.18.0.1')
      assert.equal(options.port, 9005)
      assert.equal(options.headers.host, 'storage.example.test')
      const request = new EventEmitter()
      if (options.method === 'GET') {
        assert.equal(options.path, '/' + patterns.files + '/nested/test.txt?download=1')
        const mac = createHmac('sha256', Buffer.from(key, 'hex')).update('rw:' + patterns.files + ':control0').digest('hex').slice(0, 32)
        assert.equal(options.headers.authorization, 'Bearer vercel_blob_rw_' + patterns.files + '_control0' + mac)
        request.end = () => {
          downloads++
          const answer = downloadResponse()
          const res = Readable.from(answer.chunks)
          res.statusCode = answer.status
          res.headers = { 'content-length': answer.length }
          cb(res)
        }
      } else {
        assert.equal(options.method, 'PUT')
        assert.equal(options.path, '/_api?pathname=nested%2Ftest.txt')
        assert.equal(options.headers.authorization, 'Bearer vercel_blob_client_' + patterns.files + '_stubgrant')
        const res = Readable.from([])
        res.statusCode = 200
        request.end = (bytes) => { assert.equal(bytes.toString(), 'hello'); uploads++; cb(res) }
      }
      return request
    }
    syncBuiltinESMExports()
    async function setup(slug) {
      const user = await loginEmail(slug + '@example.test')
      await createSpace(user.id, slug, slug)
      const dir = await directory(user.id, slug)
      const project = await createProject(user.id, dir.current, 'api')
      const view = { ...dir, projects: [project], appsDomain: 'apps.example.test' }
      return {
        project, view, user,
        call: (op, body = {}) => handleStorage(view, { op, id: project.id, ...body }),
      }
    }
    const a = await setup('storage-real-a')
    const b = await setup('storage-real-b')
    const other = await createProject(a.user.id, a.view.current, 'other')
    seed({ pk: 'workspace-storage#' + a.view.current.id, sk: 'placeholder' })
    assert.deepEqual(await a.call('list'), { preview: false, available: true, resources: [] })
    const dbInput = { kind: 'database', setting: 'postgres', name: 'db' }
    await assert.rejects(a.call('create', { ...dbInput, setting: 'redis' }), { message: 'invalid_request' })
    await assert.rejects(a.call('create', { kind: 'files', setting: 'public', name: 'files' }), { message: 'invalid_request' })
    assert.equal(requests.length, 0)
    const db = await a.call('create', { ...dbInput, project: b.project.id, partner: 'neon', nativeId: 'forged' })
    assert.equal(db.name, 'db')
    assert.deepEqual(requests[0], { action: 'databases', op: 'create', kind: 'postgres', partner: 'server', name: 'ws_' + db.id.slice(3), actor: 'workspace:' + a.user.id, role: 'member', via: 'dashboard' })
    const ref = { resource: db.id }
    assert.deepEqual((await b.call('list')).resources, [])
    await assert.rejects(b.call('detail', ref), { message: 'not_found' })
    await assert.rejects(a.call('detail', { ...ref, id: other.id }), { message: 'not_found' })
    assert.equal(requests.length, 1)
    const owner = under('spaces-space#storage-real-a').find((row) => row.sk.startsWith('member#'))
    next.transaction = () => seed({ ...owner, pending: true })
    await assert.rejects(a.call('create', dbInput), { message: 'forbidden' })
    assert.equal(requests.length, 1)
    seed(owner)
    const mutate = { ...ref, revision: 1, project: b.project.id, nativeId: 'forged' }
    onGet = () => { next.transaction = () => seed({ ...owner, role: 'viewer' }) }
    await assert.rejects(a.call('connect', mutate), { message: 'forbidden' })
    assert.equal(requests.at(-1).op, 'get')
    seed(owner)
    const beforeInvalid = requests.length
    await assert.rejects(a.call('connect', { ...mutate, targets: [] }), { message: 'invalid_request' })
    await assert.rejects(a.call('connect', { ...mutate, targets: ['staging'] }), { message: 'invalid_request' })
    assert.equal(requests.length, beforeInvalid)
    await a.call('connect', { ...mutate, targets: ['production'] })
    assert.equal(requests.at(-1).project, a.project.id)
    assert.equal(requests.at(-1).id, patterns.databases)
    assert.deepEqual(requests.at(-1).targets, ['production'])
    const details = await a.call('detail', ref)
    assert.equal(details.bytes, 42)
    assert.equal(details.connected, true)
    assert.doesNotMatch(JSON.stringify(details), /never-returned|nativeId|ws_/)
    native.get(patterns.databases).projects.push({ project: b.project.id })
    await assert.rejects(a.call('delete', { ...ref, revision: 2 }), { message: 'unavailable' })
    assert.equal(requests.at(-1).op, 'get')
    native.get(patterns.databases).projects.pop()
    await a.call('delete', { ...ref, revision: 2 })
    assert.equal(native.has(patterns.databases), false)
    const edge = await a.call('create', { kind: 'edge-config', setting: 'json', name: 'flags' })
    await a.call('set_item', { resource: edge.id, revision: 1, entry: 'ready', value: 'true' })
    assert.deepEqual((await a.call('detail', { resource: edge.id })).entries, [{ name: 'ready', value: 'true', bytes: 4 }])
    const files = await a.call('create', { kind: 'files', setting: 'private', name: 'assets' })
    await assert.rejects(a.call('connect', { resource: edge.id, revision: 2, targets: ['production'] }), { message: 'invalid_request' })
    let resumeConnect
    let notifyConnect
    const started = new Promise((resolve) => { notifyConnect = resolve })
    onConnect = () => new Promise((resolve) => { resumeConnect = resolve; notifyConnect() })
    const connecting = a.call('connect', { resource: edge.id, revision: 2 })
    await started
    try {
      await assert.rejects(a.call('connect', { resource: files.id, revision: 1 }), { message: 'conflict' })
      assert.equal(requests.filter((r) => r.action === 'files' && r.op === 'connect').length, 0)
    } finally {
      resumeConnect()
    }
    await connecting
    onConnect = undefined
    const fileRef = { resource: files.id, entry: 'nested/test.txt' }
    const filesDetail = await a.call('detail', fileRef)
    assert.deepEqual(filesDetail.entries, [{ name: 'nested/test.txt', bytes: 42 }])
    assert.equal(filesDetail.more, true)
    assert.doesNotMatch(JSON.stringify(filesDetail), /never-returned|downloadUrl|nativeId/)
    const uploaded = await a.call('upload', { ...fileRef, revision: 1, value: Buffer.from('hello').toString('base64') })
    assert.equal(uploads, 1)
    assert.doesNotMatch(JSON.stringify(uploaded), /stubgrant/)
    assert.deepEqual(await a.call('download', fileRef), { name: 'nested/test.txt', base64: 'aGVsbG8=' })
    assert.equal(requests.at(-1).role, 'viewer')
    assert.equal(secretReads, 1)
    assert.equal(downloads, 1)
    await assert.rejects(b.call('download', fileRef), { message: 'not_found' })
    await assert.rejects(a.call('download', { ...fileRef, id: other.id }), { message: 'not_found' })
    await assert.rejects(a.call('download', { ...fileRef, entry: '../secret' }), { message: 'invalid_request' })
    await assert.rejects(a.call('download', { ...fileRef, entry: 'https://remote.test/path' }), { message: 'invalid_request' })
    native.get(patterns.files).projects = [{ project: b.project.id }]
    await assert.rejects(a.call('download', fileRef), { message: 'unavailable' })
    native.get(patterns.files).projects = []
    native.get(patterns.files).paused = true
    await assert.rejects(a.call('download', fileRef), { message: 'unavailable' })
    native.get(patterns.files).paused = false
    assert.equal(secretReads, 1)
    assert.equal(downloads, 1)
    downloadResponse = () => ({ status: 404, chunks: [] })
    await assert.rejects(a.call('download', fileRef), { message: 'not_found' })
    downloadResponse = () => ({ status: 302, chunks: [] })
    await assert.rejects(a.call('download', fileRef), { message: 'unavailable' })
    downloadResponse = () => ({ status: 200, length: String(SPACE_FILE_DOWNLOAD_BYTES + 1), chunks: [] })
    await assert.rejects(a.call('download', fileRef), { message: 'invalid_request' })
    downloadResponse = () => ({ status: 200, chunks: [Buffer.alloc(SPACE_FILE_DOWNLOAD_BYTES), Buffer.from('!')] })
    await assert.rejects(a.call('download', fileRef), { message: 'invalid_request' })
    downloadResponse = () => {
      next.transaction = () => seed({ ...owner, pending: true })
      return { status: 200, chunks: [Buffer.from('hello')] }
    }
    await assert.rejects(a.call('download', fileRef), { message: 'forbidden' })
    seed(owner)
    await a.call('remove_file', { ...fileRef, revision: 2 })
  `,
    ],
    {
      encoding: 'utf8',
      cwd: new URL('../', import.meta.url),
      env: {
        ...process.env,
        ORBIT_DATA: '',
        AWS_ENDPOINT_URL: 'http://127.0.0.1:9003',
        AWS_ACCESS_KEY_ID: 'test',
        AWS_SECRET_ACCESS_KEY: 'test',
      },
    },
  )
  assert.equal(run.status, 0, run.stderr)
})

test('auto database provisioning binds separate production and preview databases', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict'
    import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
    import { LambdaClient } from '@aws-sdk/client-lambda'
    import { send } from './src/server/preview-table.ts'
    import { createSpace, directory, loginEmail } from './src/server/space-directory.ts'
    import { createProject } from './src/server/space-projects.ts'
    import { provisionProjectDatabases } from './src/server/space-storage.ts'
    DynamoDBClient.prototype.send = send
    const requests = []
    const native = new Map()
    let made = 0
    LambdaClient.prototype.send = async function (cmd) {
      const request = JSON.parse(Buffer.from(cmd.input.Payload).toString())
      requests.push(request)
      let result = {}
      if (request.op === 'create') {
        assert.deepEqual([request.action, request.kind, request.partner], ['databases', 'postgres', 'server'])
        const id = 'd' + (++made).toString(16).padStart(15, '0')
        result = { id, name: request.name, kind: 'postgres', partner: 'server', projects: [] }
        native.set(id, result)
      } else if (request.op === 'get') {
        result = { ...native.get(request.id), stats: { bytes: 0 } }
      } else if (request.op === 'connect') {
        const row = native.get(request.id)
        row.projects.push({ project: request.project })
        result = { id: request.id, project: request.project, connected: true }
      } else {
        assert.fail('unexpected control operation: ' + request.op)
      }
      return { Payload: Buffer.from(JSON.stringify({ ok: true, result })) }
    }
    const user = await loginEmail('auto-db@example.test')
    await createSpace(user.id, 'auto-db', 'auto-db')
    const dir = await directory(user.id, 'auto-db')
    const project = await createProject(user.id, dir.current, 'api')
    const view = { ...dir, projects: [project], appsDomain: 'apps.example.test' }
    const databases = await provisionProjectDatabases(view, project.id)
    assert.deepEqual(databases.map((database) => [database.environment, database.name]), [
      ['production', 'production'],
      ['preview', 'preview'],
    ])
    const creates = requests.filter((request) => request.op === 'create')
    assert.equal(creates.length, 2)
    assert.ok(creates.every((request) => request.name.startsWith('ws_')))
    assert.notEqual(creates[0].name, creates[1].name)
    const connects = requests.filter((request) => request.op === 'connect')
    assert.deepEqual(connects.map((request) => ({ project: request.project, targets: request.targets })), [
      { project: project.id, targets: ['production'] },
      { project: project.id, targets: ['preview'] },
    ])
    assert.deepEqual(connects.map((request) => request.id).sort(), [...native.keys()].sort())
  `,
    ],
    {
      encoding: 'utf8',
      cwd: new URL('../', import.meta.url),
      env: {
        ...process.env,
        ORBIT_DATA: '',
        AWS_ENDPOINT_URL: 'http://127.0.0.1:9003',
        AWS_ACCESS_KEY_ID: 'test',
        AWS_SECRET_ACCESS_KEY: 'test',
      },
    },
  )
  assert.equal(run.status, 0, run.stderr)
})
