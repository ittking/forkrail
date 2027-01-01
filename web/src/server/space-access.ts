import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { SpaceView } from '../lib/spaces.ts'
import { spaceMembershipCheck, accessVersion } from './space-directory.ts'
import { get, partition, put, remove, transact, ttl } from './web-table.ts'

const index = (space: string, uid: string) => 'space-access#' + space + '#' + uid
const secretKey = (secret: string) => ({ pk: 'space-key#' + createHash('sha256').update(secret).digest('hex'), sk: 'access' })
const currentMember = (view: SpaceView) => view.members.find((m) => m.email === view.user.email && !m.pending)
const roles = ['owner', 'admin', 'developer', 'viewer'] as const
export async function accessKeys(view: SpaceView, data: Record<string, unknown>) {
  const s = view.current!,
    uid = view.user.id,
    member = currentMember(view)
  if (!member) throw Error('forbidden')
  const version = await accessVersion(s.slug, member.id)
  if (!version) throw Error('forbidden')
  const pk = index(s.id, uid)
  const rows = (await partition(pk, 'key#')).filter((r) => r.expires > Date.now() && r.member === member.id)
  if (data.op === 'list')
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      write: r.write,
      created: r.created,
      expires: r.expires,
      active: r.role === member.role && r.version === version,
    }))
  const guard = await spaceMembershipCheck(uid, s.slug, [member.role])
  if (guard.ConditionCheck?.Key?.sk.S !== 'member#' + member.id) throw Error('forbidden')
  if (data.op === 'revoke') {
    const row = rows.find((r) => r.id === data.id)
    if (!row) throw Error('not_found')
    await transact([
      guard,
      remove({ pk, sk: row.sk }),
      remove(
        { pk: row.secretPk, sk: 'access' },
        { condition: '#id = :id AND #uid = :uid AND #space = :space', values: { ':id': row.id, ':uid': uid, ':space': s.id } },
      ),
    ])
    return {}
  }
  const name = typeof data.name === 'string' ? data.name.trim() : ''
  if (data.op !== 'issue' || !name || name.length > 64 || /[\x00-\x1f]/.test(name) || typeof data.write !== 'boolean') throw Error('invalid_request')
  if (rows.length >= 20) throw Error('conflict')
  if (member.role === 'viewer' && data.write) throw Error('forbidden')
  const token = 'ow_' + randomBytes(32).toString('hex')
  const key = secretKey(token)
  const created = Date.now(),
    expires = created + 30 * 86400000
  const payload = {
    version,
    id: randomUUID(),
    uid,
    space: s.id,
    slug: s.slug,
    role: member.role,
    member: member.id,
    write: data.write,
    created,
    expires,
    ttl: ttl(expires),
  }
  const fresh = { condition: 'attribute_not_exists(#pk)' }
  await transact([guard, put({ ...key, ...payload }, fresh), put({ pk, sk: 'key#' + payload.id, ...payload, name, secretPk: key.pk }, fresh)])
  return { token, expires }
}

export async function authenticateSpace(request: Request, slug: string, resolve: (uid: string, slug: string) => Promise<SpaceView>) {
  const token = /^Bearer (ow_[a-f0-9]{64})$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return null
  const row = await get(secretKey(token))
  if (!row || row.slug !== slug || !Number.isFinite(row.expires) || row.expires <= Date.now() || !roles.includes(row.role)) return null
  let view: SpaceView
  try {
    view = await resolve(row.uid, slug)
  } catch (e) {
    if (e instanceof Error && ['not_found', 'forbidden'].includes(e.message)) return null
    throw e
  }
  const member = currentMember(view)
  if (view.current?.id !== row.space || view.current?.role !== row.role || !member || member.id !== row.member || member.role !== row.role)
    return null
  if ((await accessVersion(slug, member.id)) !== row.version) return null
  return { view, write: row.write === true && member.role !== 'viewer' }
}

// Deny new commands until their exact semantics have been reviewed. A read token
// cannot manage people, issue credentials or access installation-wide functions.
const reads: Record<string, readonly string[]> = {
  view: [''],
  projects: [''],
  deployments: [''],
  insights: ['overview', 'logs'],
  analytics: ['read'],
  config: ['list'],
  hosts: ['list'],
  storage: ['list', 'detail', 'download'],
  network: ['read'],
  git: ['list'],
  releases: ['list', 'detail', 'logs'],
  automation: ['schedules', 'workflows', 'queues', 'deploy_hooks', 'webhooks'],
}
const writes: Record<string, readonly string[]> = {
  project: [''],
  config: ['set', 'remove', 'runtime'],
  releases: ['cancel', 'redeploy', 'promote', 'rollback'],
  hosts: ['add', 'verify', 'remove', 'bindDefault', 'removeDefault'],
  network: ['publish', 'firewall_enabled', 'cdn_purge', 'cdn', 'cache', 'purge', 'add', 'remove'],
  storage: ['connect', 'disconnect', 'create', 'rename', 'delete', 'set_item', 'remove_item', 'upload', 'remove_file'],
  git: ['connect', 'update', 'disconnect', 'import'],
  automation: [
    'schedule_run',
    'schedule_enable',
    'schedule_disable',
    'workflow_cancel',
    'workflow_rerun',
    'queue_retry',
    'deploy_hook_remove',
    'webhook_remove',
    'deploy_hook_create',
    'webhook_create',
    'webhook_test',
  ],
}
export function machineAllowed(data: Record<string, unknown>, write: boolean) {
  const action = data.action,
    op = data.op === undefined ? '' : data.op
  if (typeof action !== 'string' || typeof op !== 'string') return false
  return (Object.hasOwn(reads, action) && reads[action].includes(op)) || (write && Object.hasOwn(writes, action) && writes[action].includes(op))
}
