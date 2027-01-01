import { MAX_SPACE_ZIP_BYTES, normalizeGitHubZip } from './space-deploy.ts'

const API = 'https://api.github.com'
const CODELOAD = 'https://codeload.github.com'
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 3
const TIMEOUT_MS = 30_000

function unavailable(): never {
  // Provider bodies and network errors can contain signed URLs or secrets.
  throw new Error('archive_unavailable')
}

function discard(response: Response) {
  void response.body?.cancel().catch(() => {})
}

async function readArchive(response: Response, signal: AbortSignal): Promise<Uint8Array> {
  if (!response.body) unavailable()
  const length = response.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_SPACE_ZIP_BYTES)) {
    discard(response)
    if (/^\d+$/.test(length)) throw new Error('archive_too_large')
    unavailable()
  }
  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    signal.throwIfAborted()
    for (;;) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (!value.byteLength) continue
      size += value.byteLength
      if (size > MAX_SPACE_ZIP_BYTES) {
        cancel()
        throw new Error('archive_too_large')
      }
      chunks.push(value)
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
  const archive = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    archive.set(chunk, offset)
    offset += chunk.length
  }
  return archive
}

/** The caller supplies the authorized repository ID and a resolved commit, never a moving ref. */
export async function patArchive(token: string, repository: string, repositoryId: number, sha: string, directory: string): Promise<Uint8Array> {
  if (
    !/^[A-Za-z0-9_-]{1,512}$/.test(token) ||
    !/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[a-z0-9_.-]{1,100}$/i.test(repository) ||
    !Number.isSafeInteger(repositoryId) || repositoryId <= 0 ||
    sha.length !== 40 || !/^[a-f0-9]+$/i.test(sha) ||
    new TextEncoder().encode(directory).length > 200 ||
    (directory !== '' && directory.split('/').some((part) =>
      !/^[\p{L}\p{N}_. -]+$/u.test(part) || part === '.' || part === '..' || part.toLowerCase() === '.git'))
  ) throw new Error('invalid_request')

  const commit = sha.toLowerCase()
  const codeloadPaths = new Set(['legacy.zip', 'zip'].map((format) => `/${repository.toLowerCase()}/${format}/${commit}`))
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let url = new URL(`/repositories/${repositoryId}/zipball/${commit}`, API)
  let archive: Uint8Array
  try {
    for (let hop = 0; ; hop++) {
      const response = await fetch(url.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        headers: hop === 0
          ? { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }
          : { accept: 'application/zip' },
      })
      if (!response.redirected && response.status === 200) {
        archive = await readArchive(response, signal)
        break
      }
      discard(response)
      const location = response.headers.get('location')
      if (response.redirected || !REDIRECTS.has(response.status) || !location || location.length > 8192 || hop >= MAX_REDIRECTS) unavailable()
      const next = new URL(location, url)
      if (
        next.origin !== CODELOAD || next.username || next.password || next.hash ||
        !codeloadPaths.has(next.pathname.toLowerCase()) ||
        [...next.searchParams].some(([name, value]) => name.includes(token) || value.includes(token))
      ) unavailable()
      url = next
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'archive_too_large') throw new Error('archive_too_large')
    unavailable()
  }
  return normalizeGitHubZip(archive, directory)
}
