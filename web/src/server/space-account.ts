import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { spaceMembershipCheck, updateOwnSpaceName } from './space-directory.ts'
import { Cancelled, check, get, getMany, partition, remove, transact, type Item } from './web-table.ts'

const roles: readonly SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const sessionKey = /^workspace-session#[a-f0-9]{64}$/
const projectId = /^prj-[a-f0-9]{32}$/
const prefix = 'login#'
const known = new Set(['forbidden', 'not_found', 'invalid_request', 'conflict', 'unavailable'])
const mainKey = (sessionPk: string) => ({ pk: sessionPk, sk: 'login' })

type Login = { loginId: string; sessionPk: string; created: number; expires: number; agent: unknown }

function login(row: Item | null, partition: string, now: number): Login | null {
  return row &&
    row.pk === partition &&
    typeof row.loginId === 'string' &&
    row.loginId.length === 36 &&
    uuid.test(row.loginId) &&
    row.sk === prefix + row.loginId &&
    typeof row.sessionPk === 'string' &&
    row.sessionPk.length === 82 &&
    sessionKey.test(row.sessionPk) &&
    Number.isFinite(row.created) &&
    row.created >= 0 &&
    row.created <= now &&
    Number.isFinite(row.expires) &&
    row.expires > now
    ? { loginId: row.loginId, sessionPk: row.sessionPk, created: row.created, expires: row.expires, agent: row.agent }
    : null
}

function device(agent: unknown): 'mobile' | 'tablet' | 'desktop' | 'other' {
  // Never expose an arbitrary user agent or any raw string from the index.
  if (typeof agent !== 'string') return 'other'
  const value = agent.toLowerCase()
  if (/\b(tablet|ipad)\b/.test(value)) return 'tablet'
  if (/\b(mobile|phone|iphone|ios|android)\b/.test(value)) return 'mobile'
  if (/\b(desktop|laptop|windows|macos|mac|linux)\b/.test(value)) return 'desktop'
  return 'other'
}

export async function handleAccount(view: SpaceView, data: Record<string, unknown>, activeLoginId: string) {
  const space = view.current
  if (!space || !roles.includes(space.role) || (data.slug !== undefined && data.slug !== space.slug)) throw new Error('forbidden')
  const { op, id } = data
  if (
    (op !== 'view' && op !== 'rename' && op !== 'revokeOthers') ||
    (id !== undefined && (typeof id !== 'string' || id.length !== 36 || !projectId.test(id)))
  )
    throw new Error('invalid_request')
  if (typeof activeLoginId !== 'string' || activeLoginId.length !== 36 || !uuid.test(activeLoginId)) throw new Error('unavailable')

  const userId = view.user.id
  const pk = 'workspace-logins#' + userId
  const currentKey = { pk, sk: prefix + activeLoginId }
  const projectPartition = 'workspace-projects#' + space.id
  let scopeChecks = 0
  try {
    const membership = await spaceMembershipCheck(userId, space.slug, roles)
    const workspace = check({ pk: 'spaces-space#' + space.slug, sk: 'space' }, '#id = :id', { values: { ':id': space.id } })
    const current = login(await get(currentKey), pk, Date.now())
    if (!current) throw new Error('unavailable')
    let selected: { pk: string; sk: string } | undefined
    const guards = (now: number) => [
      membership,
      workspace,
      check(currentKey, '#loginId = :id AND #sessionPk = :pk AND #expires > :now', {
        values: { ':id': activeLoginId, ':pk': current.sessionPk, ':now': now },
      }),
      check(mainKey(current.sessionPk), '#userId = :uid AND #loginId = :id AND #expires > :now', {
        values: { ':uid': userId, ':id': activeLoginId, ':now': now },
      }),
      ...(selected ? [check(selected, '#id = :id', { values: { ':id': id } })] : []),
    ]
    if (id !== undefined) {
      scopeChecks = guards(Date.now()).length
      await transact(guards(Date.now()))
      // The authenticated workspace partition resolves ownership independently of the UI view.
      const match = (await partition(projectPartition, 'project#')).find(
        (row) => row.pk === projectPartition && row.id === id && typeof row.sk === 'string' && row.sk.startsWith('project#'),
      )
      if (!match) throw new Error('not_found')
      selected = { pk: projectPartition, sk: match.sk }
    }
    scopeChecks = guards(Date.now()).length

    if (op === 'rename') {
      const name = await updateOwnSpaceName(userId, data.name, guards(Date.now()))
      return { name }
    }

    await transact(guards(Date.now()))
    const now = Date.now()
    const indexes = (await partition(pk, prefix)).flatMap((row) => {
      const item = login(row, pk, now)
      return item ? [item] : []
    })
    const records = await getMany(indexes.map((row) => mainKey(row.sessionPk)))
    const sessions = indexes.flatMap((index, position) => {
      const record = records[position]
      return record?.userId === userId && record.loginId === index.loginId && Number.isFinite(record.expires) && record.expires > now
        ? [{ ...index, expires: Math.min(record.expires, index.expires) }]
        : []
    })

    if (op === 'view') {
      await transact(guards(Date.now()))
      return {
        preview: process.env.ORBIT_DATA === 'sample',
        profile: { name: view.user.name, email: view.user.email },
        sessions: sessions
          .map((session) => ({
            id: session.loginId,
            created: session.created,
            expires: session.expires,
            device: device(session.agent),
            current: session.loginId === activeLoginId,
          }))
          .sort((a, b) => Number(b.current) - Number(a.current) || b.created - a.created),
      }
    }

    const others = sessions.filter((other) => other.loginId !== activeLoginId && other.sessionPk !== current.sessionPk)
    // Each batch fits DynamoDB's 100-item limit and asserts the active login has not changed.
    for (let offset = 0; offset < others.length; offset += 47) {
      await transact([
        ...guards(Date.now()),
        ...others.slice(offset, offset + 47).flatMap((other) => [
          remove(mainKey(other.sessionPk), {
            condition: '#userId = :uid AND #loginId = :id',
            values: { ':uid': userId, ':id': other.loginId },
          }),
          remove(
            { pk, sk: prefix + other.loginId },
            {
              condition: '#loginId = :id AND #sessionPk = :pk',
              values: { ':id': other.loginId, ':pk': other.sessionPk },
            },
          ),
        ]),
      ])
    }
    return { revoked: others.length }
  } catch (error) {
    if (error instanceof Cancelled) {
      if ([0, 1, 2, 3].some((index) => error.failed(index))) throw new Error('forbidden')
      if (scopeChecks === 5 && error.failed(4)) throw new Error('not_found')
      throw new Error('conflict')
    }
    if (error instanceof Error && known.has(error.message)) throw new Error(error.message)
    throw new Error('unavailable')
  }
}
