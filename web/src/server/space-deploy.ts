/** Native workspace deployments. The caller resolves the authorized project and user records. */
import { createHash, randomUUID } from 'node:crypto'
import { crc32, createInflateRaw } from 'node:zlib'

import type { SpaceProject, SpaceUser } from '../lib/spaces.ts'
import { bucket } from './aws.ts'
import { control } from './control.ts'
import { isSample, uploadAddress } from './place.ts'
import { partition, put, write } from './web-table.ts'

/** The archive enters the dashboard in memory, before being sent to the native store. */
export const MAX_SPACE_ZIP_BYTES = 16 * 1024 * 1024
const MAX_EXPANDED_BYTES = 128 * 1024 * 1024
const MAX_ENTRIES = 10_000
const PROJECT_ID = /^prj-[a-f0-9]{32}$/
const DEPLOYMENT_ID = /^[a-f0-9]{8}$/
const SAMPLE_ID = /^sample-[a-f0-9]{32}$/

type Deployment = { id: string; state: string; created: number; url?: string }
type Entry = { start: number; end: number; data: Uint8Array; size: number; method: number; crc: number }
type NamedEntry = Entry & { path: string; dir: boolean; permissions: number }

function projectId(project: SpaceProject): string {
  const id = project.id
  if (typeof id !== 'string' || id.length !== 36 || !PROJECT_ID.test(id)) throw new Error('not_found')
  return id
}

function invalidZip(): never {
  throw new Error('invalid_zip')
}

function tooLarge(): never {
  throw new Error('archive_too_large')
}

/** Accept ordinary single-disk ZIP files. Reject extras that can reinterpret names, sizes or links. */
function checkExtras(view: DataView, start: number, end: number) {
  while (start < end) {
    if (start + 4 > end) invalidZip()
    const type = view.getUint16(start, true)
    if ([0x0001, 0x000d, 0x7075, 0x756e].includes(type)) invalidZip()
    start += 4 + view.getUint16(start + 2, true)
  }
  if (start !== end) invalidZip()
}

function readZip(bytes: Uint8Array<ArrayBufferLike>): { entries: NamedEntry[]; files: number } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => v.getUint16(at, true)
  const u32 = (at: number) => v.getUint32(at, true)
  let end = bytes.length - 22
  const earliest = Math.max(0, end - 65_535)
  while (end >= earliest && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  if (end < earliest || u16(end + 4) || u16(end + 6)) invalidZip()

  const count = u16(end + 10)
  const central = u32(end + 16)
  if (!count || u16(end + 8) !== count || central + u32(end + 12) !== end) invalidZip()
  if (count > MAX_ENTRIES) tooLarge()

  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const paths = new Map<string, boolean>()
  const entries: NamedEntry[] = []
  let expanded = 0
  let files = 0
  let at = central

  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(at) !== 0x02014b50) invalidZip()
    const flags = u16(at + 8)
    const method = u16(at + 10)
    const crc = u32(at + 16)
    const packed = u32(at + 20)
    const size = u32(at + 24)
    const nameLength = u16(at + 28)
    const extraLength = u16(at + 30)
    const commentLength = u16(at + 32)
    const attributes = u32(at + 38)
    const type = attributes >>> 28
    const local = u32(at + 42)
    const tail = at + 46 + nameLength
    const next = tail + extraLength + commentLength
    if (next > end || !nameLength || nameLength > 4096 || u16(at + 34) || (flags & ~0x080e) !== 0 || (method !== 0 && method !== 8)) invalidZip()

    const nameBytes = bytes.subarray(at + 46, tail)
    const name = decoder.decode(nameBytes)
    const dir = name.endsWith('/')
    const path = dir ? name.slice(0, -1) : name
    if (
      /^[A-Za-z]:|[\\\x00-\x1f\x7f]/.test(path) ||
      path.split('/').some((p) => !p || p === '.' || p === '..') ||
      paths.has(path) ||
      (type !== 0 && type !== (dir ? 4 : 8)) ||
      (!dir && (attributes & 0x10) !== 0) ||
      (dir && size !== 0)
    )
      invalidZip()

    paths.set(path, dir)
    if (!dir) files++
    expanded += size
    if (expanded > MAX_EXPANDED_BYTES) tooLarge()
    checkExtras(v, tail, tail + extraLength)

    if (local + 30 > central || u32(local) !== 0x04034b50 || u16(local + 8) !== method || u16(local + 26) !== nameLength) invalidZip()
    const localFlags = u16(local + 6)
    // Some streaming writers set bit 3 only in the local entry, where the descriptor is needed.
    if ((flags | localFlags) !== localFlags || ((flags ^ localFlags) & ~8) !== 0) invalidZip()
    const extraStart = local + 30 + nameLength
    const dataStart = extraStart + u16(local + 28)
    let dataEnd = dataStart + packed
    if (dataEnd > central || !nameBytes.every((byte, n) => byte === bytes[local + 30 + n])) invalidZip()
    checkExtras(v, extraStart, dataStart)
    const descriptor = (localFlags & 8) !== 0
    const sameSize = (localValue: number, expected: number) => localValue === expected || (descriptor && localValue === 0)
    if (!sameSize(u32(local + 14), crc) || !sameSize(u32(local + 18), packed) || !sameSize(u32(local + 22), size)) invalidZip()
    const data = bytes.subarray(dataStart, dataEnd)
    if (descriptor) {
      const matches = (offset: number) => offset + 12 <= central && u32(offset) === crc && u32(offset + 4) === packed && u32(offset + 8) === size
      if (dataEnd + 16 <= central && u32(dataEnd) === 0x08074b50 && matches(dataEnd + 4)) dataEnd += 16
      else if (matches(dataEnd)) dataEnd += 12
      else invalidZip()
    }
    entries.push({ start: local, end: dataEnd, data, size, method, crc, path, dir, permissions: (attributes >>> 16) & 0o777 })
    at = next
  }
  if (!files || at !== end) invalidZip()

  for (const path of paths.keys()) {
    for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
      if (paths.get(path.slice(0, slash)) === false) invalidZip()
    }
  }
  // Each byte before the directory belongs to exactly one entry, including any descriptor.
  let next = 0
  for (const entry of entries.sort((a, b) => a.start - b.start)) {
    if (entry.start !== next) invalidZip()
    next = entry.end
  }
  if (next !== central) invalidZip()
  return { entries, files }
}

async function checkData(entry: Entry) {
  if (entry.method === 0) {
    if (entry.data.length !== entry.size || crc32(entry.data) !== entry.crc) invalidZip()
    return
  }
  const inflater = createInflateRaw()
  inflater.end(entry.data)
  let length = 0
  let checksum = 0
  try {
    for await (const chunk of inflater as AsyncIterable<Buffer>) {
      length += chunk.length
      if (length > entry.size) invalidZip()
      checksum = crc32(chunk, checksum)
    }
  } finally {
    inflater.destroy()
  }
  if (length !== entry.size || checksum !== entry.crc || inflater.bytesWritten !== entry.data.length) invalidZip()
}

async function checkedZip(archive: Uint8Array) {
  if (archive.byteLength > MAX_SPACE_ZIP_BYTES) tooLarge()
  // Keep the verified bytes stable while validation, upload and control calls await I/O.
  const bytes = Uint8Array.from(archive)
  try {
    const { entries, files } = readZip(bytes)
    for (const entry of entries) await checkData(entry)
    return { bytes, files }
  } catch (error) {
    if (error instanceof Error && error.message === 'archive_too_large') throw error
    invalidZip()
  }
}

/** Turn a GitHub zipball into the standard ZIP consumed by deploySpaceProject. */
export async function normalizeGitHubZip(archive: Uint8Array, directory: string): Promise<Uint8Array> {
  if (archive.byteLength > MAX_SPACE_ZIP_BYTES) tooLarge()
  try {
    const { entries } = readZip(archive)
    const root = entries[0].path.split('/', 1)[0]
    const base = directory ? `${root}/${directory}` : root
    const prefix = base + '/'
    const encoder = new TextEncoder()
    const selected = []
    let bytes = 22
    let files = 0
    for (const entry of entries) {
      if (entry.path === root) {
        if (!entry.dir) invalidZip()
      } else if (!entry.path.startsWith(root + '/')) {
        invalidZip()
      }
      if (!entry.path.startsWith(prefix)) continue
      const relative = entry.path.slice(prefix.length)
      // A drive prefix can become the first component after removing the wrapper.
      if (/^[A-Za-z]:/.test(relative) || relative.split('/').some((part) => part.toLowerCase() === '.git')) invalidZip()
      const name = encoder.encode(relative + (entry.dir ? '/' : ''))
      bytes += 30 + 46 + name.length * 2 + entry.data.length
      if (bytes > MAX_SPACE_ZIP_BYTES) tooLarge()
      if (!entry.dir) files++
      selected.push({ entry, name, offset: 0 })
    }
    if (!files) throw new Error('not_found')

    const output = new Uint8Array(bytes)
    const view = new DataView(output.buffer)
    const u16 = (at: number, value: number) => view.setUint16(at, value, true)
    const u32 = (at: number, value: number) => view.setUint32(at, value, true)
    let at = 0
    // Copy validated compressed bytes and write fresh headers, without extra fields or descriptors.
    for (const file of selected) {
      const { entry, name } = file
      await checkData(entry)
      file.offset = at
      u32(at, 0x04034b50)
      u16(at + 4, 20)
      u16(at + 6, 0x0800)
      u16(at + 8, entry.method)
      u16(at + 12, 0x0021) // 1980-01-01, the first valid DOS date.
      u32(at + 14, entry.crc)
      u32(at + 18, entry.data.length)
      u32(at + 22, entry.size)
      u16(at + 26, name.length)
      output.set(name, at + 30)
      output.set(entry.data, at + 30 + name.length)
      at += 30 + name.length + entry.data.length
    }
    const central = at
    for (const { entry, name, offset } of selected) {
      u32(at, 0x02014b50)
      u16(at + 4, 0x0314) // Unix creator, ZIP version 2.0.
      u16(at + 6, 20)
      u16(at + 8, 0x0800)
      u16(at + 10, entry.method)
      u16(at + 14, 0x0021)
      u32(at + 16, entry.crc)
      u32(at + 20, entry.data.length)
      u32(at + 24, entry.size)
      u16(at + 28, name.length)
      const mode = (entry.dir ? 0o040000 : 0o100000) | (entry.permissions || (entry.dir ? 0o755 : 0o644))
      u32(at + 38, (mode << 16) | (entry.dir ? 0x10 : 0))
      u32(at + 42, offset)
      output.set(name, at + 46)
      at += 46 + name.length
    }
    u32(at, 0x06054b50)
    u16(at + 8, selected.length)
    u16(at + 10, selected.length)
    u32(at + 12, at - central)
    u32(at + 16, central)
    return output
  } catch (error) {
    if (error instanceof Error && (error.message === 'archive_too_large' || error.message === 'not_found')) throw error
    invalidZip()
  }
}

const samplePartition = (project: string) => `space-deploy-sample#${project}`
const samplePrefix = 'deployment#'

export async function deploySpaceProject(project: SpaceProject, user: SpaceUser, archive: Uint8Array): Promise<{ id: string }> {
  const name = projectId(project)
  const zip = await checkedZip(archive)
  if (isSample) {
    const id = 'sample-' + randomUUID().replaceAll('-', '')
    const saved = await write(
      put(
        {
          pk: samplePartition(name),
          sk: samplePrefix + id,
          project: name,
          id,
          actor: user.id,
          state: 'ready',
          created: Date.now(),
          sample: true,
        },
        { condition: 'attribute_not_exists(#pk)' },
      ),
    )
    if (!saved) throw new Error('deploy_failed')
    return { id }
  }

  const actor = `workspace:${user.id}`
  const sha256 = createHash('sha256').update(zip.bytes).digest('hex')
  const upload = { sha256, bytes: zip.bytes.length, files: zip.files }
  try {
    const ticket = await control<{ exists: boolean; url?: string; headers?: [string, string][] }>(
      { action: 'upload_url', project: name, sha256, bytes: upload.bytes },
      actor,
      'dashboard',
      'member',
    )
    if (!ticket.ok) throw new Error('deploy_failed')
    if (ticket.result.exists !== true) {
      if (!ticket.result.url) throw new Error('deploy_failed')
      const destination = uploadAddress(ticket.result.url)
      if (new URL(destination).pathname !== `/${await bucket()}/uploads/${name}/${sha256}.zip`) throw new Error('deploy_failed')
      const response = await fetch(destination, {
        method: 'PUT',
        headers: ticket.result.headers,
        body: new Blob([zip.bytes]),
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      })
      if (!response.ok) throw new Error('deploy_failed')
    }

    // Prepare a production build. Assigning public domains or promoting it is a separate action.
    const started = await control<{ id: string; project: string }>(
      { action: 'deploy', project: name, production: true, skip_domain: true, upload },
      actor,
      'dashboard',
      'member',
    )
    if (!started.ok || started.result.project !== name || !DEPLOYMENT_ID.test(started.result.id) || started.result.id.length !== 8)
      throw new Error('deploy_failed')
    const { refresh } = await import('./state.ts')
    refresh()
    return { id: started.result.id }
  } catch {
    // Do not return a signed upload URL, provider details or native configuration to the client.
    throw new Error('deploy_failed')
  }
}

export async function listSpaceDeployments(project: SpaceProject): Promise<Deployment[]> {
  const name = projectId(project)
  if (isSample) {
    return (await partition(samplePartition(name), samplePrefix))
      .flatMap((row) =>
        row.sample === true &&
        row.project === name &&
        row.id?.length === 39 &&
        SAMPLE_ID.test(row.id) &&
        row.sk === samplePrefix + row.id &&
        row.state === 'ready' &&
        Number.isFinite(row.created)
          ? [{ id: String(row.id), state: 'ready', created: Number(row.created) }]
          : [],
      )
      .sort((a, b) => b.created - a.created)
  }
  const { deploymentsOf, deploymentRecord } = await import('./state.ts')
  const deployments = (await deploymentsOf(name)).filter((d) => d.project === name && d.id.length === 8 && DEPLOYMENT_ID.test(d.id))
  const records = await Promise.all(deployments.map((d) => deploymentRecord(d.id)))
  return deployments.flatMap((d, i) => {
    if (records[i]?.project !== name) return []
    return [
      {
        id: d.id,
        state: d.status,
        created: d.createdAt,
        ...(d.status === 'ready' && d.url ? { url: `https://${d.url}` } : {}),
      },
    ]
  })
}
