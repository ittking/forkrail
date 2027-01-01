import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'

import { bucket, getObject, parameter } from '../src/server/aws.ts'
import { control, controlLater } from '../src/server/control.ts'
import { askNotifier } from '../src/server/notifier.ts'
import { uploadAddress } from '../src/server/place.ts'

test('unconfigured and nonlocal endpoints cannot use the SDK', async (t) => {
  t.mock.property(process, 'env', { ...process.env, AWS_ENDPOINT_URL: '', AWS_ACCESS_KEY_ID: 'test-key', AWS_SECRET_ACCESS_KEY: 'test-secret' })
  assert.equal(await parameter('/orbit/test'), null)
  await assert.rejects(getObject('state/routes.json'), /not configured/)
  process.env.AWS_ENDPOINT_URL = 'https://s3.amazonaws.com'
  await assert.rejects(getObject('state/routes.json'), /local Orbit VPS store/)
  await assert.rejects(control({ action: 'promote', id: 'abcdef01' }, 'test'), /local Orbit VPS store/)
})

test('sample mode ignores even explicitly configured SDK credentials', () => {
  const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import { getObject, parameter } from './src/server/aws.ts'
    assert.equal(await parameter('/orbit/test'), null)
    await assert.rejects(getObject('state/routes.json'), /Sample data has no live storage/)
  `], {
    cwd: new URL('../', import.meta.url),
    encoding: 'utf8',
    env: { ...process.env, ORBIT_DATA: 'sample', AWS_ENDPOINT_URL: 'http://127.0.0.1:9003', AWS_ACCESS_KEY_ID: 'test-key', AWS_SECRET_ACCESS_KEY: 'test-secret' },
  })
  assert.equal(child.status, 0, child.stderr)
})

test('S3, upload tickets, control and notifications use the local VPS endpoint', async (t) => {
  const seen: { path: string; payload: string; async: boolean }[] = []
  const srv = createServer(async (req, res) => {
    const data: Buffer[] = []
    for await (const chunk of req) data.push(chunk)
    seen.push({ path: req.url!, payload: Buffer.concat(data).toString(), async: req.headers['x-amz-invocation-type'] === 'Event' })
    if (req.url?.includes('/orbit-notify/') && seen.at(-1)?.payload.includes('"test_webhook"')) {
      res.writeHead(404, { 'content-type': 'application/json', 'x-amzn-errortype': 'ResourceNotFoundException' })
      res.end(JSON.stringify({ message: 'missing local service' }))
    } else if (req.url?.includes('/functions/')) {
      res.writeHead(req.headers['x-amz-invocation-type'] === 'Event' ? 202 : 200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, result: {} }))
    } else {
      res.end('local state')
    }
  }).listen(0, '127.0.0.1')
  t.after(() => { srv.closeAllConnections(); srv.close() })
  await once(srv, 'listening')
  const addr = srv.address()
  assert.ok(addr && typeof addr !== 'string')
  const origin = `http://127.0.0.1:${addr.port}`
  t.mock.property(process, 'env', { ...process.env, AWS_ENDPOINT_URL: origin, AWS_ACCESS_KEY_ID: 'test-key', AWS_SECRET_ACCESS_KEY: 'test-secret', ORBIT_BUCKET: '', ORBIT_NOTIFY_FUNCTION: 'old-cloud-notifier' })
  assert.equal(await bucket(), 'orbit-artifacts-000000000000')
  assert.equal(await getObject('state/routes.json'), 'local state')
  assert.equal(uploadAddress('/_orbit/upload/orbit-artifacts-000000000000/deployments/a.zip?ticket=abc'), `${origin}/orbit-artifacts-000000000000/deployments/a.zip?ticket=abc`)
  assert.throws(() => uploadAddress('https://s3.amazonaws.com/foreign'), /local Orbit VPS upload ticket/)
  assert.throws(() => uploadAddress('/_orbit/upload/../outside'), /Invalid Orbit VPS upload ticket/)
  assert.equal((await control({ action: 'settings', project: 'app', regions: null }, 'test')).ok, false)
  assert.equal((await control({ action: 'settings', project: 'app', keep_warm: 1 }, 'test')).ok, false)
  assert.equal((await control({ action: 'settings', project: 'app', regions: undefined, copies: 2 }, 'test')).ok, true)
  await controlLater({ action: 'domains', op: 'check', domain: 'example.org' }, 'test')
  assert.equal((await askNotifier<{ ok: boolean }>({ kind: 'test_email', to: 'test@example.org' })).ok, true)
  assert.deepEqual(seen.map(({ path }) => path.split('?')[0]), ['/orbit-artifacts-000000000000/state/routes.json', '/2015-03-31/functions/orbit-control/invocations', '/2015-03-31/functions/orbit-control/invocations', '/2015-03-31/functions/orbit-notify/invocations'])
  assert.deepEqual(JSON.parse(seen[1].payload), { action: 'settings', project: 'app', copies: 2, actor: 'test', via: 'dashboard' })
  assert.equal(seen[2].async, true)
  assert.deepEqual(JSON.parse(seen[3].payload), { kind: 'test_email', to: 'test@example.org' })
  await assert.rejects(askNotifier({ kind: 'test_webhook', webhook: 'demo' }), /Orbit VPS notification service is unavailable/)
})
