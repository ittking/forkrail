import { createHmac, randomUUID } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { SPACE_FILE_DOWNLOAD_BYTES, SPACE_FILE_UPLOAD_BYTES, SPACE_FILE_UPLOAD_PATH_LENGTH } from '../lib/space-storage-limits.ts'
import { localServicesConfigured, secret } from './aws.ts'
import { control, type ControlRequest } from './control.ts'
import { isSample } from './place.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { Cancelled, check, get, partition, put, remove, transact, type Item } from './web-table.ts'

type Kind = 'database' | 'files' | 'edge-config'
type Entry = { name: string; value: string; bytes: number }
type Code = 'forbidden' | 'not_found' | 'invalid_request' | 'conflict' | 'unavailable'
class StorageError extends Error {}
function fail(code: Code): never {
  throw new StorageError(code)
}

const readers: SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
const writers: SpaceRole[] = ['owner', 'admin', 'developer']
const managers: SpaceRole[] = ['owner', 'admin']
const kinds = ['database', 'files', 'edge-config'] as const
const projectId = /^prj-[a-f0-9]{32}$/
const resourceId = /^st-[a-f0-9]{32}$/
const actions = [
  'list',
  'detail',
  'create',
  'rename',
  'delete',
  'set_item',
  'remove_item',
  'upload',
  'download',
  'remove_file',
  'connect',
  'disconnect',
]
const safeName = (s: unknown): s is string => typeof s === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/i.test(s)
const options: Record<Kind, readonly string[]> = {
  database: ['postgres', 'redis', 'sqlite'],
  files: ['private', 'public'],
  'edge-config': ['json'],
}
function resource(row: Item) {
  return {
    id: row.id as string,
    projectId: row.projectId as string,
    kind: row.kind as Kind,
    name: row.name as string,
    setting: row.setting as string,
    created: row.created as number,
    revision: row.revision as number,
    count: (row.entries as Entry[]).length,
  }
}
function validRow(row: Item, projects: Set<string>) {
  return (
    typeof row.projectId === 'string' &&
    projects.has(row.projectId) &&
    typeof row.id === 'string' &&
    resourceId.test(row.id) &&
    row.sk === `resource#${row.projectId}#${row.id}` &&
    kinds.includes(row.kind) &&
    safeName(row.name) &&
    options[row.kind as Kind].includes(row.setting) &&
    Number.isFinite(row.created) &&
    Number.isSafeInteger(row.revision) &&
    Array.isArray(row.entries)
  )
}
function pathName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= SPACE_FILE_UPLOAD_PATH_LENGTH &&
    value.split('/').every((part) => !!part && part !== '.' && part !== '..' && /^[\p{L}\p{N} _.-]+$/u.test(part))
  )
}

export async function handleStorage(view: SpaceView, data: Record<string, unknown>, cleanup = false) {
  try {
    const space = view.current
    if (!space || (data.slug !== undefined && data.slug !== space.slug)) fail('forbidden')
    const { op, id } = data
    const preview = isSample && process.env.ORBIT_SPACES === '1'
    const live = !isSample && localServicesConfigured()
    const roles = op === 'list' || op === 'detail' || op === 'download' ? readers : !preview || op === 'delete' ? managers : writers
    if (typeof op !== 'string' || !actions.includes(op)) fail('invalid_request')
    if ((op !== 'list' || id !== undefined) && (typeof id !== 'string' || !projectId.test(id))) fail('invalid_request')
    if (!roles.includes(space.role)) fail('forbidden')

    const membership = await spaceMembershipCheck(view.user.id, space.slug, roles).catch((error: unknown) => {
      if (error instanceof Error && ['not_found', 'forbidden'].includes(error.message)) fail('forbidden')
      fail('unavailable')
    })
    // A reused slug must never authorize access to the previous workspace's partition.
    if (membership.ConditionCheck?.ExpressionAttributeValues?.[':space']?.S !== space.id) fail('forbidden')
    const projectPk = 'workspace-projects#' + space.id
    const projects = (await partition(projectPk, 'project#')).filter(
      (p) => typeof p.id === 'string' && projectId.test(p.id) && safeName(p.name) && p.sk === 'project#' + p.name,
    )
    const project = id === undefined ? undefined : projects.find((p) => p.id === id)
    if (id !== undefined && !project) fail('not_found')

    const pk = (preview ? 'workspace-storage#' : 'workspace-storage-live#') + space.id
    const prefix = project ? `resource#${project.id}#` : 'resource#'
    const allowed = new Set<string>(project ? [project.id] : projects.map((p) => p.id))
    const projectCheck = (p: Item) =>
      check(
        { pk: projectPk, sk: p.sk },
        cleanup ? '#id = :id AND attribute_exists(#deleting)' : '#id = :id AND attribute_not_exists(#deleting)',
        {
          values: { ':id': p.id },
        },
      )
    const authorized = async (p?: Item, ...changes: ReturnType<typeof put>[]) => {
      try {
        await transact([membership, ...(p ? [projectCheck(p)] : []), ...changes])
      } catch (error) {
        if (error instanceof Cancelled) {
          if (error.failed(0)) fail('forbidden')
          if (p && error.failed(1)) fail('not_found')
          fail('conflict')
        }
        fail('unavailable')
      }
    }
    if (op === 'list') {
      const rows = preview || live ? await partition(pk, prefix) : []
      await authorized(project)
      return {
        preview,
        available: preview || live,
        resources: rows.filter((r) => validRow(r, allowed) && (!live || liveRow(r))).map(resource),
      }
    }
    if (!preview && !live) fail('unavailable')
    if (!project) fail('not_found')
    const write = (...changes: ReturnType<typeof put>[]) => authorized(project, ...changes)
    if (live) return await liveStorage(data, op, pk, prefix, project.id, view.user.id, write, () => authorized(project))
    if (op === 'connect' || op === 'disconnect') fail('unavailable')
    if (op === 'create') {
      const { kind, setting, name } = data
      if (
        typeof kind !== 'string' ||
        !kinds.includes(kind as Kind) ||
        !safeName(name) ||
        typeof setting !== 'string' ||
        !options[kind as Kind].includes(setting)
      )
        fail('invalid_request')
      const itemId = 'st-' + randomUUID().replaceAll('-', '')
      const row = {
        pk,
        sk: prefix + itemId,
        id: itemId,
        projectId: project.id,
        kind,
        name,
        setting,
        created: Date.now(),
        revision: 1,
        entries: [],
      }
      await write(put(row, { condition: 'attribute_not_exists(#pk)' }))
      return resource(row)
    }
    if (typeof data.resource !== 'string' || !resourceId.test(data.resource)) fail('invalid_request')
    const key = { pk, sk: prefix + data.resource }
    const row = await get(key)
    if (!row || !validRow(row, allowed) || row.id !== data.resource) fail('not_found')
    const entries = row.entries as Entry[]
    if (op === 'detail')
      return {
        ...resource(row),
        entries: entries.map(({ name, value, bytes }) => (row.kind === 'edge-config' ? { name, value, bytes } : { name, bytes })),
      }
    if (op === 'download') {
      if (row.kind !== 'files' || !pathName(data.entry)) fail('invalid_request')
      const entry = entries.find((e) => e.name === data.entry)
      if (!entry) fail('not_found')
      return { name: entry.name, base64: entry.value }
    }
    if (!Number.isSafeInteger(data.revision)) fail('invalid_request')
    if (data.revision !== row.revision) fail('conflict')
    const condition = {
      condition: '#revision = :revision',
      values: { ':revision': row.revision },
    }
    if (op === 'delete') {
      await write(remove(key, condition))
      return {}
    }

    let name = row.name as string
    let updated = entries
    if (op === 'rename') {
      if (!safeName(data.name)) fail('invalid_request')
      name = data.name
    } else {
      const file = op === 'upload' || op === 'remove_file'
      const { entry, value } = data
      if (file ? row.kind !== 'files' || !pathName(entry) : row.kind !== 'edge-config' || !safeName(entry)) fail('invalid_request')
      if (typeof entry !== 'string') fail('invalid_request')
      updated = entries.filter((e) => e.name !== entry)
      if (op === 'set_item' || op === 'upload') {
        if (typeof value !== 'string' || updated.length >= 16) fail('invalid_request')
        let bytes: number
        if (file) {
          if (value.length > 4 * Math.ceil(SPACE_FILE_UPLOAD_BYTES / 3) || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) fail('invalid_request')
          const raw = Buffer.from(value, 'base64')
          if (raw.length > SPACE_FILE_UPLOAD_BYTES || raw.toString('base64') !== value) fail('invalid_request')
          bytes = raw.length
        } else {
          bytes = Buffer.byteLength(value)
          if (bytes > 4096) fail('invalid_request')
          try {
            JSON.parse(value)
          } catch {
            fail('invalid_request')
          }
        }
        updated.push({ name: entry, value, bytes })
      } else if (updated.length === entries.length) fail('not_found')
    }
    const next = {
      ...key,
      id: row.id,
      projectId: row.projectId,
      kind: row.kind,
      name,
      setting: row.setting,
      created: row.created,
      revision: row.revision + 1,
      entries: updated,
    }
    await write(put(next, condition))
    return resource(next)
  } catch (error) {
    if (error instanceof StorageError) throw error
    fail('unavailable')
  }
}

export type ProvisionedDatabase = { environment: 'production' | 'preview'; id: string; name: string }

export async function provisionProjectDatabases(view: SpaceView, projectId: string): Promise<ProvisionedDatabase[]> {
  const space = view.current
  if (!space) fail('forbidden')
  const call = (data: Record<string, unknown>) => handleStorage(view, { slug: space.slug, id: projectId, ...data })
  const created: ProvisionedDatabase[] = []
  try {
    for (const environment of ['production', 'preview'] as const) {
      const resource = (await call({
        op: 'create',
        kind: 'database',
        setting: 'postgres',
        name: environment,
      })) as { id?: unknown; revision?: unknown }
      if (typeof resource.id !== 'string' || typeof resource.revision !== 'number') fail('unavailable')
      created.push({ environment, id: resource.id, name: environment })
      if (!isSample) {
        await call({
          op: 'connect',
          resource: resource.id,
          revision: resource.revision,
          targets: [environment],
        })
      }
    }
    return created
  } catch (error) {
    const listed = (await call({ op: 'list' }).catch(() => null)) as { resources?: { id?: unknown; revision?: unknown }[] } | null
    for (const item of created) {
      const row = listed?.resources?.find((resource) => resource.id === item.id)
      if (typeof row?.revision !== 'number') continue
      await call({ op: 'delete', resource: item.id, revision: row.revision }).catch(() => {})
    }
    throw error
  }
}

// The web table is the ownership registry. Native names are unique even when two
// projects choose the same display name, and native IDs only come from create.
const nativeIds: Record<Kind, RegExp> = {
  database: /^d[a-f0-9]{15}$/,
  files: /^s[a-f0-9]{16}$/,
  'edge-config': /^ecfg_[a-f0-9]{26}$/,
}
const nativeName = (id: string) => 'ws_' + id.slice(3)
function liveRow(row: Item) {
  return (
    typeof row.nativeId === 'string' &&
    nativeIds[row.kind as Kind].test(row.nativeId) &&
    (row.kind !== 'database' || row.setting === 'postgres') &&
    (row.kind !== 'files' || row.setting === 'private')
  )
}
// Match the native Files client: the storage Host selects the router, but
// the TCP destination is the VPS's fixed private address. Never follow a URL
// or redirect from the router, and never pass the upload grant to a caller.
async function uploadLocal(grant: Record<string, unknown>, nativeId: string, entry: string, bytes: Buffer) {
  if (
    grant.access !== 'private' ||
    grant.pathname !== entry ||
    typeof grant.apiUrl !== 'string' ||
    typeof grant.token !== 'string' ||
    !grant.token.startsWith(`vercel_blob_client_${nativeId}_`) ||
    !/^[A-Za-z0-9_+/=.-]{1,4096}$/.test(grant.token)
  )
    fail('unavailable')
  const url = new URL(grant.apiUrl)
  if (
    url.protocol !== 'https:' ||
    url.pathname !== '/_api' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !/^[a-z0-9.-]+$/.test(url.hostname)
  )
    fail('unavailable')
  const status = await new Promise<number>((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '198.18.0.1',
        port: 9005,
        method: 'PUT',
        path: '/_api?pathname=' + encodeURIComponent(entry),
        headers: {
          host: url.hostname,
          authorization: 'Bearer ' + grant.token,
          'x-api-version': '13',
          'x-content-type': 'application/octet-stream',
          'content-length': bytes.length,
        },
        signal: AbortSignal.timeout(15_000),
      },
      (res) => {
        res.on('error', reject)
        res.on('end', () => resolve(res.statusCode ?? 0))
        res.resume()
      },
    )
    req.on('error', reject)
    req.end(bytes)
  })
  return status >= 200 && status < 300
}
// Matches the native Files router's pathname limits. Encode each component
// exactly once and never use a client-supplied host, URL, or native store ID.
function nativeFilePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Buffer.byteLength(value) <= 950 &&
    !/[\\\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value) &&
    value.split('/').every((part) => !!part && part !== '.' && part !== '..')
  )
}

async function downloadLocal(store: URL, id: string, entry: string) {
  // Same store-specific control credential as crates/common/src/files.rs.
  // Keep it server-side and let the native router enforce private access,
  // pause state and object expiry. No durable read tokens are created.
  const key = (await secret('/orbit/files/token-key')).trim()
  if (!/^[a-f0-9]{64}$/i.test(key)) fail('unavailable')
  const mac = createHmac('sha256', Buffer.from(key, 'hex')).update(`rw:${id}:control0`).digest('hex').slice(0, 32)
  const authorization = `Bearer vercel_blob_rw_${id}_control0${mac}`
  const path = `/${id}/${entry.split('/').map(encodeURIComponent).join('/')}?download=1`

  return await new Promise<Buffer>((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '198.18.0.1',
        port: 9005,
        method: 'GET',
        path,
        headers: { host: store.host, authorization },
        agent: false,
        signal: AbortSignal.timeout(15_000),
      },
      (res) => {
        res.on('error', reject)
        const status = res.statusCode
        if (status !== 200) {
          reject(new StorageError(status === 404 ? 'not_found' : 'unavailable'))
          res.destroy()
          return
        }
        const length = res.headers['content-length']
        const announced = length === undefined ? undefined : Number(length)
        if (announced !== undefined && (!Number.isSafeInteger(announced) || announced < 0 || announced > SPACE_FILE_DOWNLOAD_BYTES)) {
          reject(new StorageError('invalid_request'))
          res.destroy()
          return
        }
        let size = 0
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > SPACE_FILE_DOWNLOAD_BYTES) {
            reject(new StorageError('invalid_request'))
            res.destroy()
          } else {
            chunks.push(chunk)
          }
        })
        res.on('end', () => {
          if (announced !== undefined && announced !== size) reject(new StorageError('unavailable'))
          else resolve(Buffer.concat(chunks, size))
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

function nativeStoreUrl(raw: unknown, id: string): URL {
  if (typeof raw !== 'string') fail('unavailable')
  const url = new URL(raw)
  if (
    url.protocol !== 'https:' ||
    url.pathname !== '/' + id ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^[a-z0-9.-]+$/.test(url.hostname)
  )
    fail('unavailable')
  return url
}

const counter = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0

async function liveStorage(
  data: Record<string, unknown>,
  op: string,
  pk: string,
  prefix: string,
  project: string,
  uid: string,
  write: (...changes: ReturnType<typeof put>[]) => Promise<void>,
  authorize: () => Promise<void>,
) {
  const invoke = async (request: ControlRequest, refused?: () => Promise<void>) => {
    const result = await control<Record<string, unknown>>(
      request,
      `workspace:${uid}`,
      'dashboard',
      op === 'detail' || op === 'download' ? 'viewer' : 'member',
    )
    if (!result.ok) {
      await refused?.()
      fail('unavailable')
    }
    if (!result.result || typeof result.result !== 'object') fail('unavailable')
    return result.result
  }

  if (op === 'create') {
    const { kind, setting, name } = data
    if (
      !safeName(name) ||
      !(
        (kind === 'database' && setting === 'postgres') ||
        (kind === 'files' && setting === 'private') ||
        (kind === 'edge-config' && setting === 'json')
      )
    )
      fail('invalid_request')
    const id = 'st-' + randomUUID().replaceAll('-', '')
    const row = {
      pk,
      sk: prefix + id,
      id,
      projectId: project,
      kind,
      name,
      setting,
      created: Date.now(),
      revision: 1,
      entries: [],
    }
    // Reserve before invoking. A timeout may leave a native resource, so the
    // reservation retains its generated name for local operator reconciliation.
    await write(put({ ...row, provisioning: true }, { condition: 'attribute_not_exists(#pk)' }))
    const nameOnVps = nativeName(id)
    const made = await invoke(
      kind === 'database'
        ? {
            action: 'databases',
            op: 'create',
            kind: 'postgres',
            partner: 'server',
            name: nameOnVps,
          }
        : kind === 'files'
          ? {
              action: 'files',
              op: 'create',
              access: 'private',
              name: nameOnVps,
            }
          : { action: 'edge_config', op: 'create', name: nameOnVps },
    )
    if (typeof made.id !== 'string' || !nativeIds[kind].test(made.id) || made.name !== nameOnVps) fail('unavailable')
    await write(put({ ...row, nativeId: made.id }, { condition: '#provisioning = :yes', values: { ':yes': true } }))
    return resource(row)
  }

  if (typeof data.resource !== 'string' || !resourceId.test(data.resource)) fail('invalid_request')
  const key = { pk, sk: prefix + data.resource }
  const row = await get(key)
  if (!row || !validRow(row, new Set([project])) || !liveRow(row) || row.id !== data.resource) fail('not_found')
  if (row.busy) fail('conflict')
  const id: string = row.nativeId
  const action = row.kind === 'database' ? 'databases' : row.kind === 'files' ? 'files' : 'edge_config'
  const expectedName = nativeName(row.id)
  const readNative = async () => {
    const details = await invoke({ action, op: 'get', id })
    if (
      details.id !== id ||
      details.name !== expectedName ||
      (action === 'databases' && (details.kind !== 'postgres' || details.partner !== 'server')) ||
      (action === 'files' && details.access !== 'private') ||
      !Array.isArray(details.projects) ||
      details.projects.some((c) => !c || c.project !== project)
    )
      fail('unavailable')
    return details
  }
  if (op === 'detail') {
    await authorize()
    const details = await readNative()
    const entries: { name: string; bytes: number; value?: string }[] = []
    let more = false
    if (action === 'edge_config' && details.items && typeof details.items === 'object' && !Array.isArray(details.items)) {
      for (const [name, item] of Object.entries(details.items)) {
        const value = JSON.stringify(item)
        if (/^[A-Za-z0-9_-]{1,256}$/.test(name) && value !== undefined) entries.push({ name, value, bytes: Buffer.byteLength(value) })
      }
    } else if (action === 'files') {
      const page = await invoke({
        action,
        op: 'browse',
        id,
        flat: true,
        limit: 100,
      })
      if (!Array.isArray(page.blobs)) fail('unavailable')
      for (const blob of page.blobs.slice(0, 100)) {
        if (blob && nativeFilePath(blob.pathname) && counter(blob.size)) entries.push({ name: blob.pathname, bytes: blob.size })
      }
      more = page.hasMore === true
    }
    const stats = details.stats as { bytes?: unknown } | undefined
    await authorize()
    return {
      ...resource(row),
      entries,
      more,
      count: entries.length,
      bytes: counter(stats?.bytes) ? stats.bytes : undefined,
      connected: (details.projects as unknown[]).length > 0,
    }
  }
  if (op === 'download') {
    if (action !== 'files' || !nativeFilePath(data.entry)) fail('invalid_request')
    const entry = data.entry
    const revision = row.revision
    const checkDownload = () =>
      write(
        check(key, '#revision = :revision AND #nativeId = :id AND attribute_not_exists(#busy)', {
          values: { ':revision': revision, ':id': id },
        }),
      )
    await checkDownload()
    const details = await readNative()
    if (details.paused === true) fail('unavailable')
    const store = nativeStoreUrl(details.url, id)
    await checkDownload()
    try {
      const bytes = await downloadLocal(store, id, entry)
      return { name: entry, base64: bytes.toString('base64') }
    } finally {
      await checkDownload()
    }
  }
  if (!Number.isSafeInteger(data.revision)) fail('invalid_request')
  if (data.revision !== row.revision) fail('conflict')
  const condition = {
    condition: '#revision = :revision AND attribute_not_exists(#busy)',
    values: { ':revision': row.revision },
  }
  if (op === 'rename') {
    if (!safeName(data.name)) fail('invalid_request')
    const renamed = {
      ...key,
      ...row,
      name: data.name,
      revision: row.revision + 1,
    }
    await write(put(renamed, condition))
    return resource(renamed)
  }

  let request: ControlRequest | undefined
  let fileUpload: { entry: string; bytes: Buffer } | undefined
  let fileRemoval: string | undefined
  if (op === 'upload') {
    if (
      action !== 'files' ||
      !pathName(data.entry) ||
      typeof data.value !== 'string' ||
      data.value.length > 4 * Math.ceil(SPACE_FILE_UPLOAD_BYTES / 3)
    )
      fail('invalid_request')
    const bytes = Buffer.from(data.value, 'base64')
    if (bytes.length > SPACE_FILE_UPLOAD_BYTES || bytes.toString('base64') !== data.value) fail('invalid_request')
    fileUpload = { entry: data.entry, bytes }
    request = {
      action,
      op: 'upload_token',
      id,
      pathname: data.entry,
      content_type: 'application/octet-stream',
      overwrite: false,
    }
  } else if (op === 'remove_file') {
    const entry = data.entry
    if (
      action !== 'files' ||
      typeof entry !== 'string' ||
      !entry ||
      entry.length > 950 ||
      /[\x00-\x1f\x7f\\]/.test(entry) ||
      entry.split('/').some((part) => !part || part === '.' || part === '..')
    )
      fail('invalid_request')
    fileRemoval = entry
  } else if (op === 'delete') {
    request = action === 'databases' ? { action, op, id, partner: false } : { action, op, id }
  } else if (op === 'connect' || op === 'disconnect') {
    if (action === 'databases' && op === 'connect' && data.targets !== undefined) {
      if (
        !Array.isArray(data.targets) ||
        !data.targets.length ||
        data.targets.some((target) => target !== 'production' && target !== 'preview' && target !== 'development')
      )
        fail('invalid_request')
      request = { action, op, id, project, targets: data.targets as ('production' | 'preview' | 'development')[] }
    } else if (action === 'databases') {
      request = { action, op, id, project }
    } else {
      if (data.targets !== undefined) fail('invalid_request')
      request = { action, op, id, project }
    }
  } else {
    if (
      action !== 'edge_config' ||
      (op !== 'set_item' && op !== 'remove_item') ||
      typeof data.entry !== 'string' ||
      !/^[A-Za-z0-9_-]{1,256}$/.test(data.entry)
    )
      fail('invalid_request')
    if (op === 'remove_item')
      request = {
        action,
        op: 'patch',
        id,
        items: [{ operation: 'delete', key: data.entry }],
      }
    else {
      if (typeof data.value !== 'string' || Buffer.byteLength(data.value) > 4096) fail('invalid_request')
      let value
      try {
        value = JSON.parse(data.value)
      } catch {
        fail('invalid_request')
      }
      request = {
        action,
        op: 'patch',
        id,
        items: [{ operation: 'upsert', key: data.entry, value }],
      }
    }
  }

  // Serialize workspace writes, and verify native ownership before mutation.
  // A transport failure may have applied the change. Leave its lock in place
  // for local reconciliation instead of blindly retrying a destructive operation.
  const revision = row.revision + 1
  await authorize()
  const details = await readNative()
  if (fileRemoval !== undefined) {
    const store = nativeStoreUrl(details.url, id)
    request = {
      action: 'files',
      op: 'delete_files',
      id,
      urls: [store.href + '/' + fileRemoval.split('/').map(encodeURIComponent).join('/')],
    }
  }
  if (!request) fail('invalid_request')
  // Native connections modify shared project environment variables. Serialize
  // them across storage resources within this project as well.
  const touchesProject = op === 'connect' || op === 'disconnect' || op === 'delete'
  const projectLock = { pk, sk: 'lock#' + project }
  const claim = touchesProject ? [put({ ...projectLock, owner: row.id }, { condition: 'attribute_not_exists(#pk)' })] : []
  const release = touchesProject ? [remove(projectLock, { condition: '#owner = :owner', values: { ':owner': row.id } })] : []
  await write(put({ ...key, ...row, revision, busy: true }, condition), ...claim)
  const locked = {
    condition: '#revision = :revision AND #busy = :yes',
    values: { ':revision': revision, ':yes': true },
  }
  const updated = { ...key, ...row, revision }
  const unlock = () => write(put(updated, locked), ...release)
  // A returned refusal completed. Release the lock with a new revision so
  // explicit retries re-read native state. An interrupted invocation stays locked.
  const result = await invoke(request, unlock)
  if (fileUpload) {
    await authorize()
    if (!(await uploadLocal(result, id, fileUpload.entry, fileUpload.bytes))) {
      await unlock()
      fail('unavailable')
    }
  }
  if (op === 'delete') {
    await write(remove(key, locked), ...release)
    return {}
  }
  await unlock()
  return resource(updated)
}
