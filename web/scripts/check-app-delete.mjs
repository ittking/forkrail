import '../test/as-built.ts'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// Run from web/ after building the local-console example. No existing store or credentials are used.
const dir = mkdtempSync(join(tmpdir(), 'orbit-verify-'))
const key = randomBytes(32).toString('hex')
const port = 43043
const child = spawn('../target/debug/examples/local-console', [], {
  env: {
    PATH: process.env.PATH,
    HOME: dir,
    ORBIT_LOCAL_DIR: dir,
    ORBIT_LOCAL_KEY: key,
    ORBIT_LOCAL_STORE_PORT: String(port),
    ORBIT_LOCAL_LOG_PORT: '43044',
    AWS_EC2_METADATA_DISABLED: 'true',
    RUST_MIN_STACK: '16777216',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  await new Promise((ok, no) => {
    child.stdout.on('data', (data) => {
      if (String(data).includes('services ready')) ok()
    })
    child.on('error', no)
    child.on('exit', () => no(Error('exit')))
  })
  Object.assign(process.env, {
    ORBIT_LOCAL_CONSOLE: '1',
    ORBIT_SPACES: '1',
    ORBIT_REGISTRATION: 'open',
    ORBIT_SPACE_CREATE: 'open',
    AWS_ENDPOINT_URL: 'http://127.0.0.1:' + port,
    AWS_ACCESS_KEY_ID: 'LOCALDASH',
    AWS_SECRET_ACCESS_KEY: key,
    ORBIT_DATA: '',
    ORBIT_SERVER: '1',
  })
  const { createSpace, loginEmail } = await import('../src/server/space-directory.ts')
  const { createProject, listProjects } = await import('../src/server/space-projects.ts')
  const { get, partition } = await import('../src/server/web-table.ts')
  const { removeApplication, nativeProject } = await import('../src/server/space-native.ts')
  const { spaceView } = await import('../src/server/space-api.ts')
  const { handleStorage } = await import('../src/server/space-storage.ts')
  const { deploySpaceProject, listSpaceDeployments } = await import('../src/server/space-deploy.ts')
  const { zipSync, strToU8 } = await import('fflate')
  const assert = (await import('node:assert/strict')).default
  const user = await loginEmail('delete@example.test')
  await createSpace(user.id, 'Fixture', 'fixture')
  const space = (await spaceView(user.id, 'fixture')).current
  const project = await createProject(user.id, space, 'delete-me', true)
  const other = await createProject(user.id, space, 'keep-me', true)
  const view = await spaceView(user.id, 'fixture')
  const id = project.id
  await assert.rejects(deploySpaceProject(project, user, zipSync({ 'index.html': strToU8('example') })))
  assert.equal((await listSpaceDeployments(project)).length, 1)
  await handleStorage(view, { id, op: 'create', name: 'teststore', kind: 'edge-config', setting: 'json' })
  await handleStorage(view, { id, op: 'create', name: 'testfiles', kind: 'files', setting: 'private' })
  const pk = 'workspace-storage-live#' + space.id
  const prefix = 'resource#' + id + '#'
  assert.equal((await partition(pk, prefix)).length, 2)
  await assert.rejects(removeApplication({ ...view, user: { ...user, id: 'not-a-member' } }, id))
  assert.equal((await listSpaceDeployments(project)).length, 1)
  await removeApplication(view, id)
  assert.equal((await partition(pk, prefix)).length, 0)
  assert.equal(await get({ pk: 'workspace-projects#' + space.id, sk: 'project#' + project.name }), null)
  assert.deepEqual(
    (await listProjects(space)).map((p) => p.id),
    [other.id],
  )
  // Retry after the native service has finished but before the workspace record was removed.
  await nativeProject(user.id, other.id, 'project_delete')
  await removeApplication(view, other.id)
  assert.equal((await listProjects(space)).length, 0)
  console.log('Real local cleanup passed')
} finally {
  if (child.pid && child.exitCode === null && !child.signalCode)
    await new Promise((resolve) => {
      child.once('exit', resolve)
      child.kill()
    })
  rmSync(dir, { recursive: true, force: true })
}
