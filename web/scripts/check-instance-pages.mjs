// SSR integration check against a fresh, isolated local-console and a disposable mailbox identity.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { instancePages } from '../src/lib/instance-pages.ts'
const host = '127.0.0.1'
const probes = await Promise.all(
  [0, 1, 2].map(async () => {
    const socket = createServer().listen(0, host)
    await once(socket, 'listening')
    return socket
  }),
)
const [store, logs, port] = probes.map((s) => String(s.address().port))
await Promise.all(probes.map((s) => new Promise((resolve) => s.close(resolve))))
const dir = mkdtempSync(join(tmpdir(), 'orbit-admin-'))
const base = { PATH: process.env.PATH, HOME: dir, ORBIT_LOCAL_CONSOLE: '1', ORBIT_SERVER: '1', AWS_EC2_METADATA_DISABLED: 'true' }
const key = randomBytes(32).toString('hex')
const origin = 'http://' + host + ':' + port
const admin = 'admin@example.test'
const env = {
  ...base,
  ORBIT_CONSOLE_ORIGIN: origin,
  ORBIT_SPACES: '1',
  ORBIT_ADMIN_EMAIL: admin,
  ORBIT_REGISTRATION: 'open',
  AWS_ENDPOINT_URL: 'http://' + host + ':' + store,
  AWS_ACCESS_KEY_ID: 'LOCALDASH',
  AWS_SECRET_ACCESS_KEY: key,
}
const children = []
function launch(cmd, args, env) {
  const p = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  children.push(p)
  p.stderr.on('data', (line) => console.error(String(line).slice(0, 250)))
  return p
}
try {
  const rust = launch('../target/debug/examples/local-console', [], {
    ...base,
    ORBIT_LOCAL_DIR: dir,
    ORBIT_LOCAL_KEY: key,
    ORBIT_LOCAL_STORE_PORT: store,
    ORBIT_LOCAL_LOG_PORT: logs,
    RUST_MIN_STACK: '16777216',
  })
  const [line] = await once(rust.stdout, 'data', { signal: AbortSignal.timeout(30000) })
  assert.match(String(line), /services ready/)
  const app = process.argv.includes('--dev')
    ? launch(process.execPath, ['node_modules/vite/bin/vite.js','dev','--host',host,'--port',port,'--strictPort'],env)
    : launch(process.execPath, ['.output/server/index.mjs'], { ...env, NITRO_HOST: host, NITRO_PORT: port })
  app.stdout.resume()
  for (let i = 0; i < 120; i++) {
    if (
      await fetch(origin + '/sign-in', { redirect: 'error' })
        .then((r) => r.ok)
        .catch(() => false)
    )
      break
    assert.equal(app.exitCode, null)
    await sleep(75)
  }
  Object.assign(process.env, env)
  delete process.env.ORBIT_DATA
  const { issueCode } = await import('../src/server/space-otp.ts')
  async function post(body, cookie = '') {
    return fetch(origin + '/api/spaces', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
    })
  }
  async function login(email) {
    const code = await issueCode(email, host)
    const r = await post({ action: 'verify', email, code })
    assert.equal(r.status, 200)
    return r.headers.get('set-cookie').split(';')[0]
  }
  const owner = await login(admin)
  const member = await login('member@example.test')
  assert.equal((await post({ action: 'create', slug: 'demo', name: 'Demo' }, owner)).status, 200)
  const { client } = await import('../src/server/aws.ts')
  const { LambdaClient, InvokeCommand } = await import('@aws-sdk/client-lambda')
  async function builds(data) {
    const res = await client(LambdaClient).send(new InvokeCommand({ FunctionName: 'orbit-server', Payload: Buffer.from(JSON.stringify(data)) }))
    return JSON.parse(Buffer.from(res.Payload).toString())
  }
  assert.ok((await builds({ op: 'builds' })).most >= 1)
  assert.equal((await builds({ op: 'builds_at_once', at_once: 2 })).at_once, 2)
  assert.ok((await builds({ op: 'builds_at_once', at_once: 0 })).error)
  assert.equal((await builds({ op: 'builds' })).at_once, 2)
  assert.equal((await builds({ op: 'builds_at_once', at_once: null })).at_once, null)
  let failures = 0
  for (const [path] of instancePages) {
    const get = (cookie, locale = 'en') => fetch(origin + path, { headers: { cookie, 'accept-language': locale }, redirect: 'manual' })
    assert.equal((await get(member)).status, 404, path)
    for (const locale of ['en', 'zh-CN']) {
      const r = await get(owner, locale)
      const html = await r.text()
      const headings = Array.from(html.matchAll(/<h[12][^>]*>([^<]*)/g), (m) => m[1]).join(', ')
      console.log(path, locale, r.status, headings.slice(0, 140))
      if (
        !headings ||
        !r.ok ||
        /UnknownError|CancelledError|Sign in again|\$RX\(|data-msg=|Unable to load|Couldn.t load this page/i.test(html) ||
        (path.endsWith('/agents') && !html.includes('/w/demo/access'))
      )
        failures++
    }
  }
  assert.equal(failures, 0)
} finally {
  for (const p of children.reverse())
    if (p.exitCode === null && p.signalCode === null) {
      const exit = once(p, 'close')
      p.kill()
      await exit
    }
  rmSync(dir, { recursive: true, force: true })
}
