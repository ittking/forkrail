// Separate Vite processes keep dashboard and public-site environment settings isolated.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const host = '127.0.0.1'
const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
const children = new Set()
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  process.exitCode = code
  for (const child of children) child.kill('SIGTERM')
}
for (const port of [3041, 3042]) {
  const env = { ...process.env, ORBIT_DATA: 'sample', ORBIT_SERVER: '1' }
  delete env.ORBIT_PUBLIC_ORIGIN
  delete env.ORBIT_CONSOLE_ORIGIN
  delete env.DASHBOARD_PUBLIC_SITE
  if (port === 3042) env.DASHBOARD_PUBLIC_SITE = `${host}:${port}`
  const child = spawn(process.execPath, [vite, 'dev', '--host', host, '--port', String(port), '--strictPort'], { env, stdio: 'inherit' })
  children.add(child)
  child.on('error', error => { console.error(error.message); stop(1) })
  child.on('exit', code => { children.delete(child); stop(code ?? 1) })
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(0))
