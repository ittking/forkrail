import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'

import { LambdaClient, type InvokeCommand } from '@aws-sdk/client-lambda'
import { S3Client } from '@aws-sdk/client-s3'
import { Zip, ZipDeflate, strToU8, zipSync } from 'fflate'

import './as-built.ts'

delete process.env.ORBIT_DATA
const { deploySpaceProject, listSpaceDeployments, MAX_SPACE_ZIP_BYTES } = await import('../src/server/space-deploy.ts')

const project = { id: 'prj-' + 'a'.repeat(32), name: 'visible-name', host: 'external.example.test', created: 1 }
const user = { id: 'workspace-user-id', email: 'ignored@example.test', name: 'Test User', admin: false }
const validZip = () => zipSync({ 'index.html': strToU8('<p>hello</p>'), 'assets/style.css': strToU8('p { color: blue; }') })
const store = 'http://127.0.0.1:1'
const bucket = 'orbit-artifacts-000000000000'
const invalid = { message: 'invalid_zip' }
const failed = { message: 'deploy_failed' }

function stubControl(t: TestContext, answer: (request: any) => unknown) {
  t.mock.property(process, 'env', {
    ...process.env,
    AWS_ENDPOINT_URL: store,
    AWS_ACCESS_KEY_ID: 'test-key',
    AWS_SECRET_ACCESS_KEY: 'test-secret',
    ORBIT_BUCKET: bucket,
  })
  return t.mock.method(LambdaClient.prototype, 'send', async (command: InvokeCommand) => {
    assert.equal(command.input.FunctionName, 'orbit-control')
    const request = JSON.parse(new TextDecoder().decode(command.input.Payload as Uint8Array))
    return { Payload: new TextEncoder().encode(JSON.stringify(answer(request))) }
  })
}

test('validates ZIP, uploads the exact bytes locally, and stages production on the machine ID', async (t) => {
  const zip = validZip()
  const sha256 = createHash('sha256').update(zip).digest('hex')
  const path = `/${bucket}/uploads/${project.id}/${sha256}.zip?ticket=local`
  const actions: unknown[] = []
  stubControl(t, (request) => {
    actions.push(request)
    return request.action === 'upload_url'
      ? { ok: true, result: { exists: false, url: '/_orbit/upload' + path, headers: [['x-amz-checksum-sha256', 'expected']] } }
      : { ok: true, result: { id: 'abc123ef', project: project.id } }
  })
  const sent = t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    assert.equal(url, store + path)
    assert.equal(request.method, 'PUT')
    assert.equal(request.redirect, 'error')
    assert.equal(new Headers(request.headers).get('x-amz-checksum-sha256'), 'expected')
    assert.deepEqual(new Uint8Array(await (request.body as Blob).arrayBuffer()), zip)
    return new Response(null, { status: 200 })
  })
  assert.deepEqual(await deploySpaceProject(project, user, zip), { id: 'abc123ef' })
  const identity = { actor: `workspace:${user.id}`, via: 'dashboard', role: 'member' }
  assert.deepEqual(actions, [
    { action: 'upload_url', project: project.id, sha256, bytes: zip.length, ...identity },
    {
      action: 'deploy',
      project: project.id,
      production: true,
      skip_domain: true,
      upload: { sha256, bytes: zip.length, files: 2 },
      ...identity,
    },
  ])
  assert.equal(sent.mock.callCount(), 1)
})

test('accepts standard data descriptors and skips upload when the project already owns the source', async (t) => {
  const chunks: Uint8Array[] = []
  const streaming = new Zip((error, data) => {
    if (error) throw error
    chunks.push(data)
  })
  const entry = new ZipDeflate('folder/index.html')
  streaming.add(entry)
  entry.push(strToU8('hello'), true)
  streaming.end()
  const zip = Buffer.concat(chunks)
  const actions = stubControl(t, (request) =>
    request.action === 'upload_url' ? { ok: true, result: { exists: true } } : { ok: true, result: { id: 'abc123ef', project: request.project } },
  )
  const sent = t.mock.method(globalThis, 'fetch', () => assert.fail('cached source was uploaded again'))
  assert.deepEqual(await deploySpaceProject(project, user, zip), { id: 'abc123ef' })
  assert.equal(actions.mock.callCount(), 2)
  assert.equal(sent.mock.callCount(), 0)
})

test('refuses malformed archives and malformed machine IDs before any service call', async (t) => {
  const control = stubControl(t, () => assert.fail('invalid input reached control'))
  const sent = t.mock.method(globalThis, 'fetch', () => assert.fail('invalid input reached upload'))
  for (const id of ['visible-name', project.id + '\n', project.id + '-preview', project.id.toUpperCase()]) {
    await assert.rejects(deploySpaceProject({ ...project, id }, user, validZip()), { message: 'not_found' })
    await assert.rejects(listSpaceDeployments({ ...project, id }), { message: 'not_found' })
  }
  for (const bad of [
    new Uint8Array(0),
    strToU8('plain text'),
    validZip().subarray(0, -1),
    zipSync({}),
    zipSync({ dir: {} }),
    zipSync({ '../outside': strToU8('bad') }),
    zipSync({ 'dir\\file': strToU8('bad') }),
    zipSync({ '/absolute': strToU8('bad') }),
  ]) {
    await assert.rejects(deploySpaceProject(project, user, bad), invalid)
  }
  await assert.rejects(deploySpaceProject(project, user, new Uint8Array(MAX_SPACE_ZIP_BYTES + 1)), { message: 'archive_too_large' })
  assert.equal(control.mock.callCount(), 0)
  assert.equal(sent.mock.callCount(), 0)
})

function editedZip(edit: (bytes: Uint8Array, view: DataView, central: number) => void) {
  const bytes = zipSync({ 'index.html': strToU8('hello') }, { level: 0 })
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const central = view.getUint32(bytes.length - 22 + 16, true)
  edit(bytes, view, central)
  return bytes
}

test('rejects nonregular, encrypted, inconsistent, corrupt and expanded-over-limit entries', async (t) => {
  stubControl(t, () => assert.fail('invalid ZIP reached control'))
  const archives = [
    editedZip((_, v, central) => v.setUint32(central + 38, 0xa1ff0000, true)),
    editedZip((_, v, central) => v.setUint16(central + 8, 1, true)),
    editedZip((bytes) => {
      bytes[30] = 0x78
    }),
    editedZip((bytes) => {
      bytes[40] ^= 1
    }),
    zipSync({ a: strToU8('a'), 'a/index.html': strToU8('b') }),
  ]
  for (const archive of archives) await assert.rejects(deploySpaceProject(project, user, archive), invalid)
  const declaredLarge = editedZip((_, v, central) => v.setUint32(central + 24, 129 * 1024 * 1024, true))
  await assert.rejects(deploySpaceProject(project, user, declaredLarge), { message: 'archive_too_large' })

  const tooSmall = zipSync({ 'index.html': strToU8('hello'.repeat(100)) })
  const view = new DataView(tooSmall.buffer, tooSmall.byteOffset, tooSmall.byteLength)
  const central = view.getUint32(tooSmall.length - 6, true)
  assert.equal(view.getUint16(8, true), 8)
  view.setUint32(22, 1, true)
  view.setUint32(central + 24, 1, true)
  await assert.rejects(deploySpaceProject(project, user, tooSmall), invalid)
})

test('refuses off-host and wrong-project upload tickets, and never deploys after a failed upload', async (t) => {
  let option = 'external'
  const control = stubControl(t, (request) => {
    assert.equal(request.action, 'upload_url')
    const selected = option === 'wrong-project' ? 'someone-else' : project.id
    const url =
      option === 'external'
        ? 'https://external.example.test/archive.zip'
        : `/_orbit/upload/${bucket}/uploads/${selected}/${request.sha256}.zip?ticket=test`
    return { ok: true, result: { exists: false, url } }
  })
  const sent = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }))
  for (option of ['external', 'wrong-project', 'upload-fails']) {
    await assert.rejects(deploySpaceProject(project, user, validZip()), failed)
  }
  assert.equal(control.mock.callCount(), 3)
  assert.equal(sent.mock.callCount(), 1)
})

test('does not return a deployment if control answers for another machine', async (t) => {
  stubControl(t, (request) =>
    request.action === 'upload_url' ? { ok: true, result: { exists: true } } : { ok: true, result: { id: 'abc123ef', project: 'someone-else' } },
  )
  await assert.rejects(deploySpaceProject(project, user, validZip()), failed)
})

test('native listing ignores close names and records belonging to other machines', async (t) => {
  stubControl(t, () => assert.fail('listing invoked control'))
  process.env.ORBIT_STORE = '{"mode":"s3"}'
  const ready = 'abc123ef'
  const foreign = '1234abcd'
  const queued = 'fedc4321'
  const date = '2026-01-01T00:00:00Z'
  const activeDate = new Date().toISOString()
  const names = [project.id, `${project.id}-other`, project.name]
  const summary = (id: string, status = 'ready', created = date) => ({ id, status, target: 'production', created })
  const docs = new Map<string, unknown>([
    ['state/routes.json', { deployments: {}, hosts: {} }],
    ['state/settings.json', { base_domain: 'apps.example.test' }],
    ...names.map(
      (name) =>
        [
          `state/projects/${name}.json`,
          {
            name,
            display_name: project.id,
            deployments: name === project.id ? [summary(ready), summary(foreign), summary(queued, 'queued', activeDate)] : [summary('99999999')],
          },
        ] as const,
    ),
    [`state/deployments/${ready}.json`, { id: ready, project: project.id, target: 'production', status: 'ready', created: date }],
    [`state/deployments/${foreign}.json`, { id: foreign, project: names[1], target: 'production', status: 'ready', created: date }],
    [`state/deployments/${queued}.json`, { id: queued, project: project.id, target: 'production', status: 'queued', created: activeDate }],
  ])
  t.mock.method(S3Client.prototype, 'send', async (command: { constructor: { name: string }; input: { Key?: string } }) => {
    if (command.constructor.name === 'ListObjectsV2Command') {
      return { Contents: names.map((name) => ({ Key: `state/projects/${name}.json`, ETag: 'test' })) }
    }
    assert.equal(command.constructor.name, 'GetObjectCommand')
    const data = docs.get(command.input.Key!)
    assert.ok(data, command.input.Key)
    return { Body: { transformToString: async () => JSON.stringify(data) } }
  })
  assert.deepEqual(await listSpaceDeployments(project), [
    { id: queued, state: 'queued', created: Date.parse(activeDate) },
    { id: ready, state: 'ready', created: Date.parse(date), url: `https://${project.id}-${ready}.apps.example.test` },
  ])
})

test('sample mode writes only flagged preview-table deployments with no production URL', () => {
  const child = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict'
    import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
    import { LambdaClient } from '@aws-sdk/client-lambda'
    import { S3Client } from '@aws-sdk/client-s3'
    import { zipSync, strToU8 } from 'fflate'
    import { deploySpaceProject, listSpaceDeployments } from './src/server/space-deploy.ts'
    import { seed, rows } from './src/server/preview-table.ts'

    globalThis.fetch = () => assert.fail('sample made a network call')
    for (const service of [DynamoDBClient, LambdaClient, S3Client]) service.prototype.send = globalThis.fetch
    const project = ${JSON.stringify(project)}
    const user = ${JSON.stringify(user)}
    const zip = zipSync({ 'index.html': strToU8('sample') })
    const found = await deploySpaceProject(project, user, zip)
    assert.match(found.id, /^sample-[0-9a-f]{32}$/)
    const [row] = await listSpaceDeployments(project)
    assert.deepEqual(row, { id: found.id, state: 'ready', created: row.created })
    assert.deepEqual(await listSpaceDeployments({ ...project, id: 'prj-' + 'b'.repeat(32) }), [])
    const raw = [...rows.values()][0]
    assert.equal(raw.sample.BOOL, true)
    assert.equal(raw.project.S, project.id)
    seed({
      pk: raw.pk.S, sk: 'deployment#sample-' + '1'.repeat(32), id: 'sample-' + '1'.repeat(32),
      project: 'prj-' + 'b'.repeat(32), state: 'ready', created: 42, sample: true,
    })
    assert.deepEqual(await listSpaceDeployments(project), [row])
    await assert.rejects(deploySpaceProject(project, user, Uint8Array.of(1)), { message: 'invalid_zip' })
    assert.equal(rows.size, 2)
  `,
    ],
    {
      cwd: new URL('../', import.meta.url),
      encoding: 'utf8',
      env: { ...process.env, ORBIT_DATA: 'sample', ORBIT_SPACES: '1', AWS_ENDPOINT_URL: store },
    },
  )
  assert.equal(child.status, 0, child.stderr)
})
