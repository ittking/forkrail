import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import type { SpaceView } from '../src/lib/spaces.ts'

Object.assign(process.env, {
  ORBIT_DATA: 'sample',
  ORBIT_WORKSPACE_GIT: '0',
  ORBIT_SPACES: '1',
  ORBIT_REGISTRATION: 'open',
  ORBIT_SPACE_CREATE: 'open',
})
const { createSpace, directory, loginEmail } = await import('../src/server/space-directory.ts')
const { createProject } = await import('../src/server/space-projects.ts')
const { next, rows, seed, under } = await import('../src/server/preview-table.ts')
const { handleGit } = await import('../src/server/space-git.ts')

async function workspace(slug: string) {
  const user = await loginEmail(slug + '@example.test')
  await createSpace(user.id, slug, slug)
  const dir = await directory(user.id, slug)
  const project = await createProject(user.id, dir.current!, 'api')
  const view: SpaceView = { ...dir, projects: [project], appsDomain: 'apps.example.test' }
  return { view, project, call: (op: string, data = {}) => handleGit(view, { slug, op, id: project.id, ...data }) }
}

test('connections stay scoped to the workspace and project, regardless of identical project names', async () => {
  rows.clear()
  const a = await workspace('git-a')
  const b = await workspace('git-b')
  const c = await a.call('connect', {
    repository: 'https://github.com/example/repo.git',
    branch: 'main',
    directory: './apps/web/',
    token: 'ignored-secret',
  })
  assert.ok('repository' in c)
  assert.equal(c.repository, 'example/repo')
  assert.equal(c.directory, 'apps/web')
  assert.ok(!JSON.stringify(c).includes('ignored-secret'))
  assert.deepEqual(await a.call('list', { id: undefined }), { available: true, preview: true, connections: [c] })
  assert.deepEqual(await b.call('list'), { available: true, preview: true, connections: [] })
  await assert.rejects(b.call('list', { id: a.project.id }), { message: 'not_found' })
  await assert.rejects(b.call('import', { id: a.project.id }), { message: 'not_found' })
  await assert.rejects(b.call('connect', { slug: 'git-a', id: a.project.id }), { message: 'forbidden' })
  await assert.rejects(handleGit({ ...b.view, projects: [a.project] }, { op: 'list', id: a.project.id }), { message: 'not_found' })
})

test('import attaches metadata to the existing ID, then update, preview and disconnect never build', async () => {
  rows.clear()
  const { call, project } = await workspace('git-flow')
  const imported = await call('import')
  assert.ok('repository' in imported)
  assert.equal(imported.projectId, project.id)
  assert.equal(imported.repository, 'sample/api')
  assert.equal(imported.source, 'import')
  assert.equal(under('workspace-projects#').length, 1)
  await assert.rejects(call('import'), { message: 'conflict' })

  const updated = await call('update', { revision: imported.revision, branch: 'feature/search', directory: 'apps/web' })
  assert.ok('repository' in updated)
  assert.equal(updated.branch, 'feature/search')
  assert.notEqual(updated.revision, imported.revision)
  await assert.rejects(call('disconnect', { revision: imported.revision }), { message: 'conflict' })
  const pushed = await call('push_preview', { revision: updated.revision, branch: 'preview/test' })
  assert.ok('repository' in pushed)
  assert.equal(pushed.lastPreview?.simulated, true)
  assert.equal(pushed.lastPreview?.branch, 'preview/test')
  assert.equal(pushed.branch, 'feature/search')
  assert.equal(under('workspace-deploy').length, 0)

  await call('disconnect', { revision: pushed.revision })
  assert.deepEqual(await call('list'), { available: true, preview: true, connections: [] })
  await call('connect', { repository: 'sample/next' })
  await assert.rejects(call('disconnect', { revision: pushed.revision }), { message: 'conflict' })
})

test('rejects credentials and unsafe paths, and rechecks role and project ownership in the transaction', async () => {
  rows.clear()
  const { call } = await workspace('git-guard')
  await assert.rejects(call('connect', { repository: 'https://token@github.com/example/repo' }), { message: 'invalid_request' })
  await assert.rejects(call('connect', { repository: 'https://github.com/example/repo?token=secret' }), { message: 'invalid_request' })
  await assert.rejects(call('connect', { repository: 'example/repo', branch: '../secret' }), { message: 'invalid_request' })
  await assert.rejects(call('connect', { repository: 'example/repo', directory: '/tmp/repo' }), { message: 'invalid_request' })
  const member = under('spaces-space#git-guard').find((r) => r.sk.startsWith('member#'))!
  const writeMember = (role: string) => seed({ ...member, pk: member.pk, sk: member.sk, role })
  next.transaction = () => writeMember('developer')
  await assert.rejects(call('import'), { message: 'forbidden' })
  assert.equal(under('workspace-git#').length, 0)

  writeMember('owner')
  const connected = await call('import')
  assert.ok('revision' in connected)
  writeMember('developer')
  await assert.rejects(call('update', { revision: connected.revision, branch: 'main', directory: '' }), { message: 'forbidden' })
  const pushed = await call('push_preview', { revision: connected.revision })
  assert.ok('revision' in pushed)
  writeMember('viewer')
  await assert.rejects(call('push_preview', { revision: pushed.revision }), { message: 'forbidden' })
  writeMember('owner')
  const project = under('workspace-projects#')[0]
  next.transaction = () => {
    rows.delete(`${project.pk}|${project.sk}`)
  }
  await assert.rejects(call('disconnect', { revision: pushed.revision }), { message: 'not_found' })
})

test('live Git and signed webhook requests stay scoped with native and network stubs', () => {
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `
    import assert from 'node:assert/strict'
    import { createHmac } from 'node:crypto'
    import { LambdaClient } from '@aws-sdk/client-lambda'
    import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
    import { send, under, seed } from './src/server/preview-table.ts'
    import { createSpace, directory, loginEmail } from './src/server/space-directory.ts'
    import { createProject } from './src/server/space-projects.ts'
    import { handleGit } from './src/server/space-git.ts'
    import { nativeGit } from './src/server/space-git-native.ts'
    import { handleSpaceGitWebhook } from './src/server/space-git-webhook.ts'
    DynamoDBClient.prototype.send = send
    LambdaClient.prototype.send = () => { throw new Error('unexpected native call') }
    globalThis.fetch = () => { throw new Error('unexpected HTTP call') }
    const user = await loginEmail('git-live@example.test')
    await createSpace(user.id, 'Live mode', 'git-live')
    const dir = await directory(user.id, 'git-live')
    const project = await createProject(user.id, dir.current, 'api')
    const view = { ...dir, projects: [project], appsDomain: 'apps.example.test' }
    assert.deepEqual(await handleGit(view, { op: 'list' }), { preview: false, available: false, connections: [] })
    await assert.rejects(handleGit(view, { op: 'import', id: project.id }), { message: 'unavailable' })
    assert.equal(under('workspace-git#').length, 0)
    const space = view.current
    const other = await loginEmail('other-git@example.test')
    await createSpace(other.id, 'Other Git', 'other-git')
    const foreignDir = await directory(other.id, 'other-git')
    const foreignProject = await createProject(other.id, foreignDir.current, 'api')
    const commands = []
    nativeGit.capable = async () => true
    nativeGit.run = async (request, actor) => {
      assert.equal(actor, 'workspace:' + user.id)
      assert.equal(request.project, project.id)
      assert.deepEqual(request.workspace_guard, {
        workspace_id: space.id, workspace_slug: space.slug, project_name: project.name,
        revision: under('workspace-git-live#' + space.id)[0].revision, repository_id: 7, installation_id: 14,
      })
      const row = under('workspace-git-live#' + space.id)[0]
      assert.equal(row.phase, request.action === 'git_push' ? 'active' : 'pending')
      commands.push(request)
      return { ok: true, result: { project: project.id, git: {
        repo: 'example/repo', repo_id: 7, installation_id: 14, production_branch: 'main', workspace_id: space.id,
      } } }
    }
    process.env.ORBIT_WORKSPACE_GIT = '1'
    const connect = () => handleGit(view, { op: 'connect', id: project.id, repository: 'example/repo' })
    await assert.rejects(connect(), { message: 'forbidden' })
    assert.equal(commands.length, 0)
    seed({ pk: 'workspace-git-grants#' + space.id, sk: 'repo#example/repo', enabled: true,
      repository: 'example/repo', repositoryId: 7, installationId: 14, revision: 'a'.repeat(32) })
    await connect()
    assert.equal(commands[0].action, 'git_connect')
    const payload = { repository: { id: 7, full_name: 'example/repo' }, installation: { id: 14 },
      ref: 'refs/heads/main', before: '0'.repeat(40), after: 'a'.repeat(40) }
    const scope = { slug: 'git-live', projectId: project.id }
    async function deliver(p = payload, target = scope, delivery = 'one', key = 'test-local-only') {
      const body = JSON.stringify(p)
      const signature = createHmac('sha256', key).update(body).digest('hex')
      const request = new Request('https://example.test/webhook', { method: 'POST', body, headers: {
        'x-github-event': 'push', 'x-github-delivery': delivery, 'x-hub-signature-256': 'sha256=' + signature,
      } })
      return handleSpaceGitWebhook(request, target)
    }
    assert.equal((await deliver(payload, { ...scope, slug: 'other-git' })).status, 404)
    assert.equal((await deliver(payload, { ...scope, projectId: foreignProject.id })).status, 404)
    assert.equal((await deliver({ ...payload, installation: { id: 99 } })).status, 404)
    assert.equal((await deliver({ ...payload, repository: { ...payload.repository, id: 99 } })).status, 404)
    assert.equal((await deliver(payload, scope, 'one', 'wrong-key')).status, 401)
    const live = under('workspace-git-live#' + space.id)[0]
    seed({ ...live, phase: 'pending' })
    assert.equal((await deliver()).status, 404)
    seed(live)
    const member = under('spaces-space#git-live').find(row => row.sk.startsWith('member#'))
    seed({ ...member, role: 'developer' })
    assert.equal((await deliver()).status, 403)
    seed(member)
    assert.equal(commands.length, 1)
    assert.deepEqual(await (await deliver()).json(), { accepted: true })
    assert.equal(commands[1].require_branch_head, true)
    assert.deepEqual(await (await deliver(payload, scope, 'two')).json(), { accepted: false, duplicate: true })
    assert.equal(commands.length, 2)

  `,
    ],
    {
      cwd: new URL('../', import.meta.url),
      encoding: 'utf8',
      env: {
        ...process.env,
        ORBIT_DATA: '',
        ORBIT_WORKSPACE_GIT: '0',
        ORBIT_GITHUB_WEBHOOK_SECRET: 'test-local-only',
        AWS_ENDPOINT_URL: 'http://127.0.0.1:9003',
        AWS_ACCESS_KEY_ID: 'test',
        AWS_SECRET_ACCESS_KEY: 'test',
      },
    },
  )
  assert.equal(run.status, 0, run.stderr)
})
