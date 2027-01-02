/** Workspace identities and membership records share the dashboard's local table. */
import { randomUUID } from 'node:crypto'
import type { TransactWriteItem } from '@aws-sdk/client-dynamodb'
import type { SpaceMember, SpaceRole, SpaceSummary, SpaceUser, SpaceView } from '../lib/spaces.ts'
import { spaceAvatar } from './space-avatar.ts'
import { Cancelled, check, get, getMany, partition, put, remove, transact, update, type Item, type Key } from './web-table.ts'

type Directory = Omit<SpaceView, 'projects' | 'appsDomain'>
type Space = { id: string; slug: string; name: string; owners: number; avatar?: string | null }
type Member = SpaceMember & { spaceId: string }
type Link = { id: string; slug: string; spaceId: string }
type Identity = { id: string }

type ErrorCode =
  | 'forbidden'
  | 'not_found'
  | 'invalid_email'
  | 'invalid_name'
  | 'invalid_avatar'
  | 'invalid_slug'
  | 'slug_taken'
  | 'already_member'
  | 'last_owner'
  | 'invalid_role'
  | 'conflict'
class DirectoryError extends Error {
  constructor(code: ErrorCode) {
    super(code)
  }
}
function fail(code: ErrorCode): never {
  throw new DirectoryError(code)
}
async function action<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof DirectoryError) throw error
    // The API uses short error codes. Store failures must not expose keys or request details.
    return fail('conflict')
  }
}

const users = (id: string): Key => ({ pk: `spaces-user#${id}`, sk: 'account' })
const inbox = (email: string) => `spaces-email#${email}`
const identities = (email: string): Key => ({ pk: inbox(email), sk: 'identity' })
const links = (email: string, slug: string): Key => ({ pk: inbox(email), sk: `space#${slug}` })
const spaces = (slug: string): Key => ({ pk: `spaces-space#${slug}`, sk: 'space' })
const members = (slug: string, id: string): Key => ({ pk: spaces(slug).pk, sk: `member#${id}` })
const bootstrap: Key = { pk: 'spaces-config', sk: 'admin' }
const NEW = { condition: 'attribute_not_exists(#pk)' }

export function emailOf(input: unknown): string {
  const email = typeof input === 'string' ? input.trim().toLowerCase() : ''
  const [local, domain, extra] = email.split('@')
  if (
    email.length > 254 ||
    !local ||
    local.length > 64 ||
    !domain ||
    extra !== undefined ||
    !/^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !domain.includes('.') ||
    !domain.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  )
    fail('invalid_email')
  return email
}

function slugOf(input: unknown): string {
  if (typeof input !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(input)) fail('invalid_slug')
  return input
}

function nameOf(input: unknown): string {
  const name = typeof input === 'string' ? input.trim() : ''
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/u.test(name)) fail('invalid_name')
  return name
}

function avatarOf(input: unknown): string | null {
  try {
    return spaceAvatar(input)
  } catch {
    return fail('invalid_avatar')
  }
}

function roleOf(role: unknown): SpaceRole {
  if (role === 'owner' || role === 'admin' || role === 'developer' || role === 'viewer') return role
  return fail('invalid_role')
}

function configuredAdmin() {
  if (process.env.ORBIT_DATA === 'sample') return 'owner@example.test'
  try {
    return emailOf(process.env.ORBIT_ADMIN_EMAIL)
  } catch {
    return null
  }
}
const openRegistration = () => process.env.ORBIT_REGISTRATION === 'open'
const canCreate = (user: SpaceUser) => user.admin || process.env.ORBIT_SPACE_CREATE === 'open'
const ordinary = (role: SpaceRole) => role === 'developer' || role === 'viewer'
const accountName = (email: string) => email.slice(0, email.indexOf('@'))

async function read<T>(key: Key): Promise<T | null> {
  return (await get(key)) as T | null
}
function userView(user: SpaceUser): SpaceUser {
  return { id: user.id, email: user.email, name: user.name, admin: user.admin }
}
async function account(id: string): Promise<SpaceUser> {
  const user = await read<SpaceUser>(users(id))
  if (!user) fail('not_found')
  return userView(user)
}

async function membership(space: Space, email: string): Promise<Member | null> {
  const link = await read<Link>(links(email, space.slug))
  if (!link || link.spaceId !== space.id) return null
  const member = await read<Member>(members(space.slug, link.id))
  return member && member.email === email && member.spaceId === space.id ? member : null
}

async function context(userId: string, slug: string) {
  const [user, space] = await Promise.all([account(userId), read<Space>(spaces(slugOf(slug)))])
  if (!space) fail('not_found')
  const member = await membership(space, user.email)
  if (!member || member.pending) fail('forbidden')
  return { user, space, member }
}

/** Compare the active membership and its role in the same transaction as another resource write. */
export function spaceMembershipCheck(userId: string, slug: string, roles: readonly SpaceRole[] = ['owner', 'admin']): Promise<TransactWriteItem> {
  return action(async () => {
    const { space, member } = await context(userId, slug)
    if (!roles.includes(member.role)) fail('forbidden')
    const condition = matchMember(member)
    return check(members(space.slug, member.id), condition.condition, { values: condition.values })
  })
}

function matchMember(member: Member) {
  return {
    condition: '#spaceId = :space AND #email = :email AND #role = :role AND #pending = :pending',
    values: { ':space': member.spaceId, ':email': member.email, ':role': member.role, ':pending': member.pending },
  }
}

async function entries(email: string): Promise<Link[]> {
  return (await partition(inbox(email), 'space#')) as Link[]
}

async function pending(email: string): Promise<{ link: Link; member: Member }[]> {
  const all = await entries(email)
  const found = (await getMany(all.map((link) => members(link.slug, link.id)))) as (Member | null)[]
  return all.flatMap((link, i) => {
    const member = found[i]
    return member?.pending && member.email === email && member.spaceId === link.spaceId ? [{ link, member }] : []
  })
}

export function canLogin(input: string): Promise<boolean> {
  return action(async () => {
    const email = emailOf(input)
    if (openRegistration() || (await read<Identity>(identities(email)))) return true
    if (email === configuredAdmin() && !(await get(bootstrap))) return true
    return (await pending(email)).length > 0 || !!(await read<Identity>(identities(email)))
  })
}

/** Only call after the email-code service has atomically consumed a valid, one-time code. */
export function loginEmail(input: string): Promise<SpaceUser> {
  return action(async () => {
    const email = emailOf(input)
    const user = await verifiedAccount(email)
    // Process each invitation in its own transaction so a revoked invitation cannot block the rest.
    for (const { link, member } of await pending(email)) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = attempt === 0 ? member : await read<Member>(members(link.slug, link.id))
        if (!current?.pending) break
        try {
          await transact(accept(link, current, user))
          break
        } catch (error) {
          if (!(error instanceof Cancelled)) throw error
          if (attempt === 3) {
            if ((await read<Member>(members(link.slug, link.id)))?.pending) fail('conflict')
          }
        }
      }
    }
    return user
  })
}

function accept(link: Link, member: Member, user: SpaceUser): TransactWriteItem[] {
  const match = matchMember(member)
  return [
    update(members(link.slug, link.id), 'SET #pending = :active, #name = :name', {
      condition: match.condition,
      values: { ...match.values, ':active': false, ':name': user.name },
    }),
    ...(member.role === 'owner' ? [ownerCount(link.slug, link.spaceId, 1)] : []),
  ]
}

async function verifiedAccount(email: string): Promise<SpaceUser> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const identity = await read<Identity>(identities(email))
    const existing = identity ? await account(identity.id) : null
    const firstAdmin = email === configuredAdmin() && !(await get(bootstrap))
    if (existing && (!firstAdmin || existing.admin)) return existing
    const invitation = !existing && !firstAdmin && !openRegistration() ? (await pending(email))[0] : null
    if (!existing && !firstAdmin && !openRegistration() && !invitation) {
      // Another verified login may have created the account and accepted the last invite.
      if (await read<Identity>(identities(email))) continue
      fail('forbidden')
    }
    const user: SpaceUser = existing ? { ...existing, admin: true } : { id: randomUUID(), email, name: accountName(email), admin: firstAdmin }
    const writes = existing
      ? [update(users(user.id), 'SET #admin = :admin', { condition: '#email = :email', values: { ':admin': true, ':email': email } })]
      : [put({ ...users(user.id), ...user }, NEW), put({ ...identities(email), id: user.id }, NEW)]
    if (firstAdmin) writes.push(put({ ...bootstrap, id: user.id }, NEW))
    if (invitation) writes.push(...accept(invitation.link, invitation.member, user))
    try {
      await transact(writes)
      return user
    } catch (error) {
      if (!(error instanceof Cancelled)) throw error
    }
  }
  return fail('conflict')
}

const summary = (space: Space, role: SpaceRole): SpaceSummary => ({
  id: space.id,
  slug: space.slug,
  name: space.name,
  role,
  domain: null,
  avatar: space.avatar ?? null,
})

export function directory(userId: string, slug?: string): Promise<Directory> {
  return action(async () => {
    const requested = slug === undefined ? null : await context(userId, slug)
    const user = requested?.user ?? (await account(userId))
    const all = await entries(user.email)
    const [records, memberships] = await Promise.all([
      getMany(all.map((link) => spaces(link.slug))) as Promise<(Space | null)[]>,
      getMany(all.map((link) => members(link.slug, link.id))) as Promise<(Member | null)[]>,
    ])
    const available = all.flatMap((link, i) => {
      const space = records[i]
      const member = memberships[i]
      return space?.id === link.spaceId && member?.email === user.email && member.spaceId === link.spaceId && !member.pending
        ? [summary(space, member.role)]
        : []
    })
    const current = requested ? available.find((space) => space.id === requested.space.id) : null
    if (requested && !current) fail('forbidden')
    const roster = current ? (await partition(spaces(current.slug).pk, 'member#')).map(memberView) : []
    roster.sort((a, b) => Number(a.pending) - Number(b.pending) || a.email.localeCompare(b.email))
    return { user, spaces: available, current: current ?? null, members: roster, canCreate: canCreate(user) }
  })
}
function memberView(member: Item): SpaceMember {
  return { id: member.id, email: member.email, name: member.name, role: member.role, pending: member.pending }
}

export function createSpace(
  userId: string,
  name: string,
  slug = 'ws-' + randomUUID().replaceAll('-', '').slice(0, 16),
  avatar?: unknown,
): Promise<{ slug: string; id: string }> {
  return action(async () => {
    const user = await account(userId)
    if (!canCreate(user)) fail('forbidden')
    const space: Space = { id: randomUUID(), name: nameOf(name), slug: slugOf(slug), owners: 1, avatar: avatarOf(avatar) }
    const member: Member = { id: randomUUID(), spaceId: space.id, email: user.email, name: user.name, role: 'owner', pending: false }
    try {
      await transact([put({ ...spaces(slug), ...space }, NEW), ...newMember(space, member)])
    } catch (error) {
      if (error instanceof Cancelled && (error.failed(0) || (await get(spaces(slug))))) fail('slug_taken')
      throw error
    }
    return { slug, id: space.id }
  })
}

function newMember(space: Space, member: Member) {
  return [
    put({ ...links(member.email, space.slug), id: member.id, slug: space.slug, spaceId: space.id }, NEW),
    put({ ...members(space.slug, member.id), ...member }, NEW),
  ]
}

function ownerCount(slug: string, spaceId: string, delta: 1 | -1) {
  return update(spaces(slug), 'ADD #owners :delta', {
    condition: delta < 0 ? '#id = :space AND #owners > :one' : '#id = :space',
    values: { ':space': spaceId, ':delta': delta, ...(delta < 0 ? { ':one': 1 } : {}) },
  })
}

export function changeSpace(userId: string, slug: string, operation: string, data: Record<string, unknown>): Promise<void> {
  return action(async () => {
    const { space, member: actor } = await context(userId, slug)
    const actorKey = members(slug, actor.id)
    const authority = matchMember(actor)
    const authorityCheck = check(actorKey, authority.condition, { values: authority.values })

    if (operation === 'rename') {
      if (actor.role !== 'owner') fail('forbidden')
      await transact([
        authorityCheck,
        update(spaces(slug), 'SET #name = :name', { condition: '#id = :space', values: { ':name': nameOf(data.name), ':space': space.id } }),
      ])
      return
    }

    if (operation === 'avatar') {
      if (actor.role !== 'owner') fail('forbidden')
      if (!Object.hasOwn(data, 'avatar')) fail('invalid_avatar')
      await transact([
        authorityCheck,
        update(spaces(slug), 'SET #avatar = :avatar', {
          condition: '#id = :space',
          values: { ':avatar': avatarOf(data.avatar), ':space': space.id },
        }),
      ])
      return
    }

    if (operation !== 'leave' && actor.role !== 'owner' && actor.role !== 'admin') fail('forbidden')
    if (operation === 'invite') {
      const email = emailOf(data.email)
      const role = roleOf(data.role)
      if (actor.role === 'admin' && !ordinary(role)) fail('forbidden')
      const member: Member = { id: randomUUID(), spaceId: space.id, email, name: accountName(email), role, pending: true }
      try {
        await transact([authorityCheck, ...newMember(space, member)])
      } catch (error) {
        if (error instanceof Cancelled && !error.failed(0) && error.failed(1)) fail('already_member')
        throw error
      }
      return
    }

    if (operation !== 'leave' && operation !== 'remove' && operation !== 'role') fail('not_found')
    if (operation !== 'leave' && (typeof data.id !== 'string' || !data.id || data.id.length > 64)) fail('not_found')
    const id = operation === 'leave' ? actor.id : (data.id as string)
    const targetKey = members(slug, id)
    const target = id === actor.id ? actor : await read<Member>(targetKey)
    if (!target || target.spaceId !== space.id) fail('not_found')
    const nextRole = operation === 'role' ? roleOf(data.role) : null
    if (operation !== 'leave' && actor.role === 'admin' && (!ordinary(target.role) || (nextRole && !ordinary(nextRole)))) fail('forbidden')
    if (nextRole !== null && nextRole === target.role) return

    const match = matchMember(target)
    const writes: TransactWriteItem[] = actor.id === id ? [] : [authorityCheck]
    if (nextRole !== null) {
      writes.push(
        update(targetKey, 'SET #role = :nextRole, #accessVersion = :version', {
          ...match,
          values: { ...match.values, ':nextRole': nextRole, ':version': randomUUID() },
        }),
      )
    } else {
      writes.push(
        remove(targetKey, match),
        remove(links(target.email, slug), {
          condition: '#id = :id AND #spaceId = :space',
          values: { ':id': id, ':space': space.id },
        }),
      )
    }

    const delta = target.pending ? 0 : Number(nextRole === 'owner') - Number(target.role === 'owner')
    if (delta === -1 && space.owners <= 1) fail('last_owner')
    if (delta !== 0) writes.push(ownerCount(slug, space.id, delta === -1 ? -1 : 1))
    try {
      await transact(writes)
    } catch (error) {
      if (error instanceof Cancelled && delta === -1 && error.failed(writes.length - 1)) {
        const latest = await read<Space>(spaces(slug))
        if (latest?.id === space.id && latest.owners <= 1) fail('last_owner')
      }
      throw error
    }
  })
}

/** Update only the authenticated person's account, with the caller's session and membership guards. */
export async function updateOwnSpaceName(userId: string, input: unknown, guards: TransactWriteItem[]): Promise<string> {
  let name: string
  try {
    name = nameOf(input)
  } catch {
    throw new Error('invalid_request')
  }
  await transact([...guards, update(users(userId), 'SET #name = :name', { condition: '#id = :id', values: { ':id': userId, ':name': name } })])
  return name
}

export async function accessVersion(slug: string, memberId: string) {
  const row = await get(members(slug, memberId))
  return row && !row.pending ? String(row.accessVersion ?? memberId) : null
}
