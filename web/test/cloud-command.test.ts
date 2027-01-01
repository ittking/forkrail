import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'

import { cloudMayAsk, cloudMayRun, isClouds, refusalIn } from '../src/server/cloud-command.ts'

test("only Cloud's own word counts, for this server and for a while", () => {
  const cloud = generateKeyPairSync('ed25519')
  const other = generateKeyPairSync('ed25519')
  const hex = (key: typeof cloud.publicKey) => key.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex')
  const now = 1_798_550_000
  const word = (key = cloud.privateKey, until = now + 300, server = 'srv0123456789abcdef', what = 'command') => `${until}.${sign(null, Buffer.from(`forkrail-cloud.${what}.${server}.${until}`), key).toString('hex')}`
  const connected = { server: 'srv0123456789abcdef', command_keys: [hex(other.publicKey), hex(cloud.publicKey)] }
  assert.equal(isClouds(word(), connected, now), true)
  assert.equal(isClouds(word(), undefined, now), false)
  assert.equal(isClouds(word(), { server: connected.server }, now), false)
  assert.equal(isClouds(word(), { ...connected, command_keys: [hex(other.publicKey), 'nokey'] }, now), false)
  assert.equal(isClouds(word(cloud.privateKey, now - 61), connected, now), false)
  assert.equal(isClouds(word(cloud.privateKey, now + 3600), connected, now), false)
  assert.equal(isClouds(word(cloud.privateKey, now + 300, 'srvffffffffffffffff'), connected, now), false)
  // What lets a visitor in, or opens the live link, is no command.
  assert.equal(isClouds(word(cloud.privateKey, now + 300, connected.server, 'visit'), connected, now), false)
  assert.equal(isClouds(word().replace(/^\d+/, String(now + 301)), connected, now), false)
  assert.equal(isClouds('', connected, now), false)
  // Its word for the logs is for nothing else, and the other way round.
  const logs = word(cloud.privateKey, now + 300, connected.server, 'logs')
  assert.deepEqual([isClouds(logs, connected, now, 'logs'), isClouds(logs, connected, now), isClouds(word(), connected, now, 'logs')], [true, false, false])
})

test("Cloud's word for the logs gets it one project's, and nothing else", () => {
  assert.deepEqual(cloudMayAsk('POST', '/api/v1/projects/shop/logs', 'logs'), { project: 'shop' })
  // Whoever has the other one asks for this one: a program that shows logs needs no more than that.
  assert.equal(cloudMayAsk('POST', '/api/v1/projects/shop/logs'), null)
  for (const [method, path] of [['GET', 'projects/shop/logs'], ['POST', 'projects/shop/logs/query'], ['POST', 'projects//logs'], ['GET', 'whoami'], ['POST', 'uploads'], ['POST', 'cloud/put'], ['POST', 'cloud/logs'], ['POST', 'schedules'], ['POST', 'projects/shop/redirects'], ['POST', 'projects/shop/routes'], ['POST', 'logs'], ['GET', 'projects/shop/env']]) assert.equal(cloudMayAsk(method, `/api/v1/${path}`, 'logs'), null, `${method} ${path}`)
})

test('Cloud asks for its own projects, and for nothing else here', () => {
  assert.deepEqual(cloudMayAsk('GET', '/api/v1/whoami'), {})
  assert.deepEqual(cloudMayAsk('POST', '/api/v1/uploads'), {})
  assert.deepEqual(cloudMayAsk('POST', '/api/v1/cloud/put'), {})
  assert.deepEqual(cloudMayAsk('POST', '/api/v1/projects/shop/redirects'), { project: 'shop' })
  assert.deepEqual(cloudMayAsk('POST', '/api/v1/projects/shop/routes'), { project: 'shop' })
  assert.deepEqual(cloudMayAsk('POST', '/api/v1/schedules'), { schedules: true })
  const here = { shop: {} }
  assert.equal(cloudMayRun({ op: 'run', project: 'shop' }, here), true)
  for (const op of [{ op: 'run', project: 'billing' }, { op: 'run' }, { op: 'list', project: 'shop' }, { op: 'enable', project: 'shop' }, { op: 'run', project: 'toString' }]) assert.equal(cloudMayRun(op, here), false, JSON.stringify(op))
  for (const [method, path] of [['GET', 'schedules'], ['POST', 'schedules/shop'], ['GET', 'projects'], ['GET', 'projects/shop/env'], ['POST', 'projects/shop/env'], ['POST', 'projects/shop/env/x'], ['POST', 'deployments'], ['GET', 'projects/shop/redirects'], ['POST', 'projects//routes'], ['POST', 'projects/shop/routes/x'], ['POST', 'server/backup'], ['GET', 'cloud/look'], ['POST', 'logout'], ['POST', '']]) assert.equal(cloudMayAsk(method, `/api/v1/${path}`), null, `${method} ${path}`)
})

test('how a project stands is an answer, with its reason, and no refusal', () => {
  assert.equal(refusalIn({ state: 'taken', error: 'this server has a project called shop already' }), undefined)
  assert.equal(refusalIn({ state: 'failed', id: 'abc', error: 'npm run build ended with 1' }), undefined)
  assert.equal(refusalIn({ state: 'ready', id: 'abc', error: null }), undefined)
  assert.equal(refusalIn({ projects: { shop: { state: 'failed', error: 'no' } } }), undefined)
  assert.equal(refusalIn({ error: 'this server is not connected' }), 'this server is not connected')
  assert.equal(refusalIn({ errorMessage: 'timed out' }), 'timed out')
  assert.equal(refusalIn(null), undefined)
})
