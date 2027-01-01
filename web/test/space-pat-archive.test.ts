import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strToU8, unzipSync, zipSync } from 'fflate'
import './as-built.ts'

process.env.ORBIT_DATA = 'sample'
process.env.ORBIT_SPACES = '1'
const { patArchive } = await import('../src/server/space-pat-archive.ts')
const { deploySpaceProject, MAX_SPACE_ZIP_BYTES } = await import('../src/server/space-deploy.ts')

const token = 'mock-pat-never-used'
const repository = 'example/App'
const id = 42
const sha = 'a'.repeat(40)
const api = `https://api.github.com/repositories/${id}/zipball/${sha}`
const codeload = `https://codeload.github.com/example/App/legacy.zip/${sha}`
const root = 'example-App-aaaaaaaa'
const file = strToU8('export default 1\n')
const mockZip = () => zipSync({
  [`${root}/`]: new Uint8Array(0),
  [`${root}/README.md`]: strToU8('# Demo'),
  [`${root}/apps/web/main.mjs`]: file,
  [`${root}/apps/web/assets/页面.txt`]: strToU8('你好'),
  [`${root}/apps/webapp/other.mjs`]: file,
})
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } })

test('fetches the frozen repository ID, leaves the PAT on the API, and stages the selected subtree', async (t) => {
  const sent = t.mock.method(globalThis, 'fetch', async (url: string, request: RequestInit) => {
    const headers = new Headers(request.headers)
    assert.equal(request.redirect, 'manual')
    assert.equal(request.method, 'GET')
    if (url === api) {
      assert.equal(headers.get('authorization'), 'Bearer ' + token)
      return redirect(codeload + '?token=short-lived-download-ticket')
    }
    assert.equal(url, codeload + '?token=short-lived-download-ticket')
    assert.equal(headers.has('authorization'), false)
    assert.equal(headers.has('cookie'), false)
    return new Response(mockZip())
  })
  const archive = await patArchive(token, repository, id, sha, 'apps/web')
  const files = unzipSync(archive)
  assert.deepEqual(Object.keys(files).sort(), ['assets/页面.txt', 'main.mjs'])
  assert.deepEqual(files['main.mjs'], file)
  assert.deepEqual(files['assets/页面.txt'], strToU8('你好'))
  assert.equal(sent.mock.callCount(), 2)

  const project = { id: 'prj-' + 'b'.repeat(32), name: 'app', host: 'app.example.test', created: 1 }
  const user = { id: 'test-user', email: 'user@example.test', name: 'Test User', admin: false }
  assert.match((await deploySpaceProject(project, user, archive)).id, /^sample-[a-f0-9]{32}$/)
  assert.equal(sent.mock.callCount(), 2)
})

test('strips the wrapper for the repository root and rejects a missing directory', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(mockZip()))
  const files = unzipSync(await patArchive(token, repository, id, sha, ''))
  assert.deepEqual(Object.keys(files).sort(), ['README.md', 'apps/web/assets/页面.txt', 'apps/web/main.mjs', 'apps/webapp/other.mjs'])
  await assert.rejects(patArchive(token, repository, id, sha, 'apps/missing'), { message: 'not_found' })
})

test('refuses untrusted redirects and credential reflection before the next request', async (t) => {
  let target = ''
  const sent = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, api)
    return redirect(target)
  })
  const targets = [
    codeload.replace('https:', 'http:'),
    codeload.replace('codeload.github.com', 'codeload.github.com.evil.example'),
    codeload.replace('codeload.github.com', 'codeload.github.com:8443'),
    codeload.replace('codeload.github.com', 'user@codeload.github.com'),
    codeload.replace('codeload.github.com', '127.0.0.1'),
    api,
    codeload.replace('/App/', '/Other/'),
    codeload.replace(sha, 'b'.repeat(40)),
    codeload + '?value=' + encodeURIComponent(token),
    codeload + '?' + encodeURIComponent(token) + '=value',
  ]
  for (const url of targets) {
    target = url
    await assert.rejects(patArchive(token, repository, id, sha, ''), { message: 'archive_unavailable' })
  }
  assert.equal(sent.mock.callCount(), targets.length)
})

test('caps redirect chains and hides provider messages, URLs and thrown transport errors', async (t) => {
  let answer = () => redirect(codeload)
  const sent = t.mock.method(globalThis, 'fetch', async (_url: string, request: RequestInit) => {
    if (sent.mock.callCount() > 1) assert.ok(!new Headers(request.headers).has('authorization'))
    return answer()
  })
  await assert.rejects(patArchive(token, repository, id, sha, ''), { message: 'archive_unavailable' })
  assert.equal(sent.mock.callCount(), 4)
  sent.mock.resetCalls()
  answer = () => new Response('private body ' + token, { status: 403 })
  await assert.rejects(patArchive(token, repository, id, sha, ''), { message: 'archive_unavailable' })
  sent.mock.resetCalls()
  answer = () => { throw new Error('request failed ' + token + ' ' + codeload) }
  await assert.rejects(patArchive(token, repository, id, sha, ''), (error: Error) => {
    assert.equal(error.message, 'archive_unavailable')
    assert.equal(error.cause, undefined)
    return true
  })
})

test('rejects malformed input without a request', async (t) => {
  const sent = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected request'))
  for (const [pat, repo, repoId, ref, folder] of [
    [token + '\r\nInjected', repository, id, sha, ''],
    [token, 'https://github.com/example/App', id, sha, ''],
    [token, 'example/..', id, sha, ''],
    [token, repository, Number.MAX_SAFE_INTEGER + 1, sha, ''],
    [token, repository, id, 'main', ''],
    [token, repository, id, sha + '\n', ''],
    [token, repository, id, sha, 'apps/../other'],
    [token, repository, id, sha, '/apps'],
  ] as const) {
    await assert.rejects(patArchive(pat, repo, repoId, ref, folder), { message: 'invalid_request' })
  }
  assert.equal(sent.mock.callCount(), 0)
})

test('limits both declared and streamed downloads and cancels oversized bodies', async (t) => {
  const chunk = new Uint8Array(1024 * 1024)
  let cancelled = false
  let declared = true
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(chunk) },
    cancel() { cancelled = true },
  }), declared ? { headers: { 'content-length': String(MAX_SPACE_ZIP_BYTES + 1) } } : undefined))
  for (const known of [true, false]) {
    declared = known
    cancelled = false
    await assert.rejects(patArchive(token, repository, id, sha, ''), { message: 'archive_too_large' })
    assert.equal(cancelled, true)
  }
})

test('rejects unsafe ZIP entries, extra wrappers and corrupt file data', async (t) => {
  let archive = new Uint8Array(0)
  t.mock.method(globalThis, 'fetch', async () => new Response(archive))
  const corrupt = zipSync({ [`${root}/file`]: file }, { level: 0 })
  corrupt[30 + root.length + '/file'.length] ^= 0xff
  for (const bad of [
    zipSync({ [`${root}/../escape`]: file }),
    zipSync({ [`${root}/C:drive`]: file }),
    zipSync({ [`${root}/.git/config`]: file }),
    zipSync({ [`${root}/safe`]: file, 'other/unsafe': file }),
    zipSync({ [`${root}/link`]: [strToU8('/etc/passwd'), { os: 3, attrs: 0o120777 << 16 }] }),
    corrupt,
  ]) {
    archive = Uint8Array.from(bad)
    await assert.rejects(patArchive(token, repository, id, sha, ''), { message: 'invalid_zip' })
  }
})
