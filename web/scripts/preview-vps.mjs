// Real, persistent loopback preview. Never load the SMTP password into Vite.
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'

process.umask(0o077)
const root = fileURLToPath(new URL('../../', import.meta.url))
const home = join(homedir(), '.config', 'orbit-local')
const data = join(home, 'store')
mkdirSync(data, { recursive: true, mode: 0o700 })
const config = join(home, 'smtp.json')
if (statSync(config).mode & 0o077) throw Error('Set smtp.json permissions to 0600')
const mail = JSON.parse(readFileSync(config, 'utf8'))
if (!mail.ORBIT_SPACE_SMTP_FROM || !Object.keys(mail).every((k) => k.startsWith('ORBIT_SPACE_SMTP_'))) throw Error('Invalid local SMTP settings')
const keyPath = join(home, 'dashboard.key')
try {
  writeFileSync(keyPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 })
} catch (error) {
  if (error.code !== 'EEXIST') throw error
}
const key = readFileSync(keyPath, 'utf8')
if (!/^[a-f0-9]{64}$/.test(key) || statSync(keyPath).mode & 0o077) throw Error('Invalid local credential')
execFileSync('cargo', ['build', '--offline', '--locked', '-j2', '-p', 'orbit-cli', '--bin','orbit'], { cwd: root, stdio: 'inherit' })
execFileSync('cargo', ['build', '--offline', '--locked', '-j2', '-p', 'orbit-server', '--example', 'local-console'], { cwd: root, stdio: 'inherit' })
const host = '127.0.0.1'
const base = {
  PATH: process.env.PATH,
  HOME: homedir(),
  TMPDIR: process.env.TMPDIR,
  LANG: process.env.LANG,
  ORBIT_SERVER: '1',
  ORBIT_LOCAL_CONSOLE: '1',
  ORBIT_CONSOLE_ORIGIN: 'http://127.0.0.1:3041',
  ORBIT_PUBLIC_ORIGIN: 'http://127.0.0.1:3042',
  ORBIT_APPS_DOMAIN: 'apps.localhost',
  AWS_EC2_METADATA_DISABLED: 'true',
  AWS_CONFIG_FILE: '/dev/null',
  AWS_SHARED_CREDENTIALS_FILE: '/dev/null',
}
const children = new Set()
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) child.kill('SIGTERM')
}
function launch(binary, args, env, stdio = 'inherit') {
  const child = spawn(binary, args, { cwd: join(root, 'web'), env, stdio })
  children.add(child)
  child.on('error', (error) => {
    console.error(error.message)
    stop(1)
  })
  child.on('exit', (code) => {
    children.delete(child)
    stop(code ?? 1)
  })
  return child
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
const backend = launch(
  join(root, 'target/debug/examples/local-console'),
  [],
  {
    ...base,
    ORBIT_CONSOLE_ORIGIN: undefined,
    ORBIT_PUBLIC_ORIGIN: undefined,
    ORBIT_APPS_DOMAIN: undefined,
    ...mail,
    ORBIT_WORKSPACE_GIT: process.env.ORBIT_WORKSPACE_GIT,
    ORBIT_LOCAL_DIR: data,
    ORBIT_LOCAL_KEY: key,
    RUST_MIN_STACK: '16777216',
  },
  ['ignore', 'pipe', 'inherit'],
)
createInterface({ input: backend.stdout }).on('line', (line) => {
  if (line !== 'Orbit local services ready' || stopping) return
  console.log(line)
  for (const port of [3041, 3042]) {
    const env = { ...base }
    if (port === 3041)
      Object.assign(env, {
        ORBIT_SPACES: '1',
        ORBIT_WORKSPACE_GIT: process.env.ORBIT_WORKSPACE_GIT,
        ORBIT_ADMIN_EMAIL: mail.ORBIT_SPACE_SMTP_FROM,
        ORBIT_REGISTRATION: 'invite',
        ORBIT_SPACE_CREATE: 'admin',
        AWS_ENDPOINT_URL: 'http://127.0.0.1:3043',
        AWS_ACCESS_KEY_ID: 'LOCALDASH',
        AWS_SECRET_ACCESS_KEY: key,
      })
    launch(process.execPath, ['node_modules/vite/bin/vite.js', 'dev', '--host', host, '--port', String(port), '--strictPort'], env)
  }
})
