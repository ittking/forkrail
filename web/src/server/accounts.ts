/*
 * People, the install's team, its members and their sessions, in the dashboard's table
 * (`web-table.ts`; deploy/install/web.yaml).
 *
 * An install has one team. It's made the first time one of the install's
 * owners signs in, and everyone who can sign in is a member of it with a role:
 * owner, member, developer or viewer. Someone an owner adds before they've ever
 * signed in gets their user at once (from their public GitHub profile), so
 * adding and signing in are one path; `seen` stays unset until they come.
 *
 * A person's id is forkrail's own, a number from a counter, and they sign in
 * through an identity that points at it: their GitHub account for now
 * (`identity#github#<id>`, unique by its key, as GitHub's id never changes while
 * a username can). On a server of one's own (`place.ts`) there are others, and a
 * person's `github_id` can be missing: whoever opened a link root made there
 * (`forkrail sign-in`, `identity#server#owner`), and a name with a password
 * (`identity#name#<name>`), which anyone on the team can have beside their
 * GitHub account or without one.
 *
 * Every change is one transaction whose conditions are made from what was just
 * read; one that lost a race with another change is read and tried again. The
 * team item counts its owners, so the last one can't be demoted or removed. A
 * membership has a start (`created`): a session older than it isn't the
 * member's, so someone removed and added again never gets an old session back.
 */

import { createHash, randomBytes } from 'node:crypto'

import type { TransactWriteItem } from '@aws-sdk/client-dynamodb'

import { TRIES, TRIES_ALL, TRIES_WINDOW_MS, guesser, hashPassword, passwordMatches } from './password.ts'
import { Cancelled, add, check, get, getMany, keys, ofUser, partition, put, remove, transact, ttl, update, write, writeMany, type Item } from './web-table.ts'

export type Role = 'owner' | 'member' | 'developer' | 'viewer'
export const ROLES: Role[] = ['owner', 'member', 'developer', 'viewer']

/** A GitHub account, as GitHub describes it. */
export type Profile = { id: number; login: string; name: string | null; avatar: string | null }

/** Someone who may use the dashboard, and as what. */
export type Account = { userId: number; /** Null for someone without a GitHub account here. */ githubId: number | null; login: string; name: string | null; avatar: string | null; role: Role }

/** Who is making a change, for the audit trail. */
export type Actor = { userId: number | null; login: string; ip?: string | null }

export type MemberRow = Account & { joinedAt: number; lastSeenAt: number | null }
export type TeamRow = { id: number; slug: string; name: string; createdAt: number }
export type SessionRow = { id: string; createdAt: number; lastSeenAt: number; ip: string | null; agent: string | null; current: boolean }

/** A session lasts this long after it was last used. */
export const SESSION_DAYS = 30
/** How often a session in use is marked as seen (and its end pushed out). */
const TOUCH_MINUTES = 10
const DAY = 86_400_000
/** How many times a change that lost a race is read and tried again. */
const ATTEMPTS = 4

/** What's stored for a session, a terminal's token or a login's secret: its SHA-256, in hex. */
export function digest(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

/** A user and their membership as an account. */
export function accountOf(user: Item, member: Item): Account {
  return { userId: user.id, githubId: user.github_id ?? null, login: user.login, name: user.name ?? null, avatar: user.avatar ?? null, role: member.role as Role }
}

/** An entry of the audit trail, for a transaction: who did what, kept for good, one partition a day. */
export function audited(by: Actor, action: string, subject: string | null, detail?: Record<string, unknown>) {
  const at = Date.now()
  const iso = new Date(at).toISOString()
  return put({ pk: `audit#${iso.slice(0, 10)}`, sk: `${iso}#${randomBytes(4).toString('hex')}`, at, actor_id: by.userId ?? undefined, actor: by.login, action, subject: subject ?? undefined, detail, ip: by.ip ?? undefined })
}

/** Run `attempt` again while a change it raced with cancels it. */
export async function retrying<T>(attempt: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await attempt()
    } catch (e) {
      if (!(e instanceof Cancelled) || i >= ATTEMPTS - 1) throw e
      await new Promise((done) => setTimeout(done, 15 * 2 ** i + Math.random() * 15))
    }
  }
}

/** Who a GitHub account signs in as: their user id, or null if it's new here. */
async function githubUser(githubId: number): Promise<number | null> {
  const found = await get(keys.github(githubId))
  return typeof found?.id === 'number' ? found.id : null
}

/**
 * A GitHub account's role in the team, read now: `owner` for one of the install's owners, the
 * member's role for a member, null for anyone else. For pushes (`pushes.ts`), whose pusher is
 * whoever GitHub says, by their account's id.
 */
export async function roleOfGithub(githubId: number, installOwner: boolean): Promise<Role | null> {
  if (installOwner) return 'owner'
  const userId = await githubUser(githubId)
  if (userId === null) return null
  const member = await get(keys.member(userId))
  return member && (ROLES as string[]).includes(member.role) ? (member.role as Role) : null
}

/** A new person's id, the next number. One a lost race took is skipped. */
function newUserId(): Promise<number> {
  return add(keys.userIds, 'n', 1)
}

function newIdentity(githubId: number, id: number, now: number) {
  return put({ ...keys.github(githubId), id, github_id: githubId, created: now }, { condition: 'attribute_not_exists(#pk)' })
}

/** A person's GitHub profile as it is now, onto their user (made if new). A name or picture GitHub no longer gives is kept. */
function profileWrite(id: number, profile: Profile, now: number, seen: boolean) {
  const set = ['#id = :id', '#github_id = :github', '#login = :login', '#created = if_not_exists(#created, :now)']
  const values: Record<string, unknown> = { ':id': id, ':github': profile.id, ':login': profile.login, ':now': now }
  if (profile.name !== null) {
    set.push('#name = :name')
    values[':name'] = profile.name
  }
  if (profile.avatar !== null) {
    set.push('#avatar = :avatar')
    values[':avatar'] = profile.avatar
  }
  if (seen) set.push('#seen = :now')
  return update(keys.user(id), `SET ${set.join(', ')}`, { values })
}

/** The install's team, the first time: named after whoever comes first. */
function newTeam(login: string, now: number, owners: number, name = `${login}'s projects`) {
  const slug = login.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40) || 'team'
  return put({ ...keys.team, id: 1, slug, name, created: now, owners }, { condition: 'attribute_not_exists(#pk)' })
}

/** One owner more or fewer. Fewer only while another is left. */
function owners(by: 1 | -1) {
  return by < 0 ? update(keys.team, 'ADD #owners :by', { condition: '#owners > :one', values: { ':by': -1, ':one': 1 } }) : update(keys.team, 'ADD #owners :by', { condition: 'attribute_exists(#pk)', values: { ':by': 1 } })
}

const NEEDS_OWNER = 'The team needs an owner: make someone else one first'

/** Where a sign-in comes from, for the person's list of sessions and the audit trail. */
export type From = { ip: string | null; agent: string | null }
export type SignedIn = { token: string; account: Account }

/** Someone at the door with their identity proved, as `enter` lets them in. */
type Proved = {
  /** Their user, if they've been here before (or were added). */
  userId: number | null
  /** They own the install, so they may always come in, as an owner. */
  installOwner: boolean
  how: 'github' | 'link' | 'password'
  login: string
  /** The identity, pointing at their new user. */
  identity: (id: number, now: number) => TransactWriteItem
  /** What this sign-in says of them, onto their user (made if new). */
  profile: (id: number, now: number) => TransactWriteItem
  /** What else must hold for this sign-in to count, in the same transaction. */
  also?: TransactWriteItem[]
}

/**
 * Make a session for someone who proved who they are: its token and their role, or null if they
 * may not come in. An owner of the install always may, and is made an owner of the team (and the
 * team itself, the first time). Anyone else must already be a member. One attempt, for `retrying`.
 */
async function enter(who: Proved, from: From): Promise<{ token: string; userId: number; role: Role } | null> {
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  const known = who.userId !== null
  const [team, member = null] = await getMany([keys.team, ...(known ? [keys.member(who.userId!)] : [])])
  if (!who.installOwner && !member) return null
  const id = who.userId ?? (await newUserId())
  const items = [...(who.also ?? []), ...(known ? [] : [who.identity(id, now)]), who.profile(id, now)]
  let role: Role
  if (who.installOwner) {
    const wasOwner = member?.role === 'owner'
    if (!team) items.push(newTeam(who.login, now, 1))
    else if (!wasOwner) items.push(owners(1))
    if (!member) items.push(put({ ...keys.member(id), id, role: 'owner', created: now }, { condition: 'attribute_not_exists(#pk)' }))
    else if (!wasOwner) items.push(update(keys.member(id), 'SET #role = :owner', { condition: '#role = :was AND #created = :created', values: { ':owner': 'owner', ':was': member.role, ':created': member.created } }))
    role = 'owner'
  } else {
    // Still the membership just read: a removal in between leaves no session behind.
    items.push(check(keys.member(id), '#created = :created', { values: { ':created': member!.created } }))
    role = member!.role
  }
  const expires = now + SESSION_DAYS * DAY
  items.push(put({ ...keys.session(digest(token)), uid: id, how: who.how, created: now, seen: now, expires, ttl: ttl(expires), ip: from.ip ?? undefined, agent: from.agent?.slice(0, 300) }, { condition: 'attribute_not_exists(#pk)' }))
  items.push(audited({ userId: id, login: who.login, ip: from.ip }, 'sign_in', null))
  await transact(items)
  return { token, userId: id, role }
}

/** Sign a GitHub account in: one of the install's owners, or a member of the team. Null if it's neither. */
export async function signIn(profile: Profile, installOwner: boolean, from: From): Promise<SignedIn | null> {
  return retrying(async () => {
    const entered = await enter(
      {
        userId: await githubUser(profile.id),
        installOwner,
        how: 'github',
        login: profile.login,
        identity: (id, now) => newIdentity(profile.id, id, now),
        profile: (id, now) => profileWrite(id, profile, now, true),
      },
      from,
    )
    if (!entered) {
      await write(audited({ userId: null, login: profile.login, ip: from.ip }, 'sign_in_refused', `github:${profile.id}`))
      return null
    }
    return { token: entered.token, account: { userId: entered.userId, githubId: profile.id, login: profile.login, name: profile.name, avatar: profile.avatar, role: entered.role } }
  })
}

/** What the person who holds a server is called until they say otherwise. */
const SERVER_OWNER = 'owner'

/**
 * Sign in by the secret of a link (`signin#<its hash>`), which works once, for as long as it says.
 * One that root made on the server (`forkrail sign-in`) is for the person who holds the server,
 * always the same and an owner of the team; one an owner made (`makeLink`) is for whoever it names.
 * Null if there's no such link any more, or its person has left the team.
 */
export async function signInByLink(secret: string, from: From): Promise<SignedIn | null> {
  const link = keys.signInLink(digest(secret))
  return retrying(async () => {
    const now = Date.now()
    const [made, owner] = await getMany([link, keys.serverOwner])
    if (!made || !(made.expires > now)) return null
    const roots = made.uid === undefined
    const userId: number | null = roots ? (owner?.id ?? null) : made.uid
    const was = userId === null ? null : await get(keys.user(userId))
    const login = was?.login ?? SERVER_OWNER
    const entered = await enter(
      {
        userId,
        installOwner: roots,
        how: 'link',
        login,
        identity: (id, at) => put({ ...keys.serverOwner, id, created: at }, { condition: 'attribute_not_exists(#pk)' }),
        profile: (id, at) =>
          update(keys.user(id), 'SET #id = :id, #login = if_not_exists(#login, :login), #created = if_not_exists(#created, :now), #seen = :now', { values: { ':id': id, ':login': login, ':now': at } }),
        // Used up with the sign-in: of two browsers with one link, one gets in.
        also: [remove(link, { condition: '#expires > :now', values: { ':now': now } })],
      },
      from,
    )
    return entered && { token: entered.token, account: { userId: entered.userId, githubId: was?.github_id ?? null, login, name: was?.name ?? null, avatar: was?.avatar ?? null, role: entered.role } }
  })
}

/* ── people without a GitHub account ─────────────────────────── */

/** A name to sign in with: as short and plain as a GitHub username, or an email address. */
export const validName = (name: string) => /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/.test(name)

/** The name someone signs in with, and whether they've chosen their password. */
export type NameAndPassword = { name: string | null; set: boolean }

export async function passwordOf(userId: number): Promise<NameAndPassword> {
  const [user, kept] = await getMany([keys.user(userId), keys.password(userId)])
  return { name: user?.sign_in_name ?? null, set: !!kept }
}

/** Whether anyone signs in with a password here. */
export async function anyPasswords(): Promise<boolean> {
  return !!(await get(keys.passwords))
}

/** Someone new on the team, with a name to sign in with and nothing else yet: `makeLink` lets them in. Null if the name is taken. */
export async function addPerson(name: string, role: Role, by: Actor): Promise<number | null> {
  return retrying(async () => {
    const [taken, team] = await getMany([keys.name(name), keys.team])
    if (taken) return null
    const [id, now] = [await newUserId(), Date.now()]
    const items = [
      put({ ...keys.name(name), id, created: now }, { condition: 'attribute_not_exists(#pk)' }),
      put({ ...keys.user(id), id, login: name, sign_in_name: name, created: now }),
      put({ ...keys.member(id), id, role, added_by: by.userId ?? undefined, created: now }),
      audited(by, 'member_added', name, { role }),
    ]
    if (!team) items.push(newTeam(by.login, now, role === 'owner' ? 1 : 0))
    else if (role === 'owner') items.push(owners(1))
    await transact(items)
    return id
  })
}

/** The secret of a link that signs `userId` in, once and before `expires`. */
export async function makeLink(userId: number, expires: number, by: Actor): Promise<string> {
  const secret = randomBytes(32).toString('hex')
  await transact([
    check(keys.member(userId), 'attribute_exists(#pk)'),
    put({ ...keys.signInLink(digest(secret)), uid: userId, created: Date.now(), expires, ttl: ttl(expires) }),
    audited(by, 'link_made', String(userId)),
  ])
  return secret
}

/**
 * Give someone a name and a password to sign in with, or change them. False if the name is
 * somebody else's. Whether they may (they know the one before, say) is the caller's to ask.
 */
export async function setPassword(userId: number, name: string, password: string, by: Actor): Promise<boolean> {
  const hash = await hashPassword(password)
  return retrying(async () => {
    const [user, theirs] = await getMany([keys.user(userId), keys.name(name)])
    if (!user || (theirs && theirs.id !== userId)) return false
    const now = Date.now()
    const items = [
      put({ ...keys.password(userId), hash, set: now }),
      // What they're called here, too, until GitHub says it.
      update(keys.user(userId), typeof user.github_id === 'number' ? 'SET #sign_in_name = :name' : 'SET #sign_in_name = :name, #login = :name', { values: { ':name': name } }),
      put({ ...keys.passwords, since: now }),
      audited(by, 'password_set', name),
    ]
    if (!theirs) items.push(put({ ...keys.name(name), id: userId, created: now }, { condition: 'attribute_not_exists(#pk)' }))
    const before = user.sign_in_name
    if (typeof before === 'string' && before.toLowerCase() !== name.toLowerCase()) items.push(remove(keys.name(before), { condition: '#id = :id', values: { ':id': userId } }))
    await transact(items)
    return true
  })
}

/** Whether `password` is the one `userId` has. */
export async function knowsPassword(userId: number, password: string): Promise<boolean> {
  const kept = await get(keys.password(userId))
  return !!kept && passwordMatches(password.slice(0, 256), kept.hash)
}

/** Compared with when there's none, so an unknown name takes as long to refuse as a wrong password. */
let nobodys: Promise<string> | null = null
/** Wrong passwords for one name in ten minutes, from anywhere. */
const TRIES_FOR_A_NAME = 100

/**
 * Sign in with a name and a password. `tries` when there were too many: ten from an address in ten
 * minutes, and more from everywhere together. Counted before the password is looked at, so guesses
 * sent all at once each take one.
 */
export async function signInByPassword(name: string, password: string, from: From): Promise<SignedIn | 'wrong' | 'tries'> {
  const window = Math.floor(Date.now() / TRIES_WINDOW_MS)
  const until = ttl((window + 2) * TRIES_WINDOW_MS)
  if ((await add(keys.signInTries(`ip#${guesser(from.ip)}`, window), 'n', 1, until)) > TRIES) return 'tries'
  const wide = [keys.signInTries(`name#${name.toLowerCase()}`, window), keys.signInTries('all', window)]
  const [forName, all] = await getMany(wide)
  if ((forName?.n ?? 0) >= TRIES_FOR_A_NAME || (all?.n ?? 0) >= TRIES_ALL) return 'tries'

  const who = await get(keys.name(name))
  const kept = who && (await get(keys.password(who.id)))
  if (!(await passwordMatches(password.slice(0, 256), kept?.hash ?? (await (nobodys ??= hashPassword(randomBytes(16).toString('hex')))))) || !who || !kept) {
    await Promise.all(wide.map((key) => add(key, 'n', 1, until)))
    return 'wrong'
  }
  const signedIn = await retrying(async () => {
    const user = await get(keys.user(who.id))
    if (!user) return null
    const entered = await enter(
      {
        userId: who.id,
        installOwner: false,
        how: 'password',
        login: user.login,
        identity: () => put({ ...keys.name(name), id: who.id }),
        profile: (id, at) => update(keys.user(id), 'SET #seen = :now', { values: { ':now': at } }),
        // Still their password: not one changed while this was on its way.
        also: [check(keys.password(who.id), '#hash = :hash', { values: { ':hash': kept.hash } })],
      },
      from,
    )
    return entered && { token: entered.token, account: { userId: who.id, githubId: user.github_id ?? null, login: user.login, name: user.name ?? null, avatar: user.avatar ?? null, role: entered.role } }
  })
  return signedIn ?? 'wrong'
}

/** How a session was signed in, and when. */
export async function sessionStart(token: string): Promise<{ how: string | null; created: number } | null> {
  const session = await get(keys.session(digest(token)))
  return session ? { how: session.how ?? null, created: session.created } : null
}

/**
 * Give someone who came in without GitHub their account there: they're the same person whichever
 * way they sign in from then on. False if they have one already, or if it's someone else's here.
 */
export async function linkGithub(userId: number, profile: Profile, by: Actor): Promise<boolean> {
  return retrying(async () => {
    const [user, theirs] = await getMany([keys.user(userId), keys.github(profile.id)])
    if (!user || (typeof user.github_id === 'number' && user.github_id !== profile.id)) return false
    if (theirs) return theirs.id === userId
    const now = Date.now()
    await transact([newIdentity(profile.id, userId, now), profileWrite(userId, profile, now, false), audited(by, 'github_linked', `github:${profile.id}`)])
    return true
  })
}

/** Who a session's token belongs to, if the session is live and they're still a member. */
export async function sessionAccount(token: string): Promise<Account | null> {
  const key = keys.session(digest(token))
  const now = Date.now()
  const session = await get(key)
  if (!session || !(session.expires > now)) return null
  const [user, member] = await getMany([keys.user(session.uid), keys.member(session.uid)])
  if (!user || !member || member.created > session.created) return null
  if (session.seen < now - TOUCH_MINUTES * 60_000) {
    const expires = now + SESSION_DAYS * DAY
    await Promise.all([
      // Only while it's there: a session ended meanwhile stays ended.
      write(update(key, 'SET #seen = :now, #expires = :expires, #ttl = :ttl', { condition: 'attribute_exists(#pk)', values: { ':now': now, ':expires': expires, ':ttl': ttl(expires) } })),
      write(update(keys.user(user.id), 'SET #seen = :now', { condition: 'attribute_exists(#pk)', values: { ':now': now } })),
    ])
  }
  return accountOf(user, member)
}

export async function signOut(token: string) {
  await write(remove(keys.session(digest(token))))
}

/** A session's or token's name on the pages: the first 16 hex digits of its stored hash. */
const shortId = (item: Item, kind: string) => (item.pk as string).slice(kind.length + 1, kind.length + 17)

/** A person's live sessions, newest use first. Each is named by the start of its stored hash. */
export async function sessionsOf(userId: number, currentToken: string | null): Promise<SessionRow[]> {
  const current = currentToken ? digest(currentToken).slice(0, 16) : null
  const now = Date.now()
  const live = (await ofUser(userId, 'session#')).filter((s) => s.expires > now)
  live.sort((a, b) => b.seen - a.seen)
  return live.slice(0, 100).map((s) => {
    const id = shortId(s, 'session')
    return { id, createdAt: s.created, lastSeenAt: s.seen, ip: s.ip ?? null, agent: s.agent ?? null, current: id === current }
  })
}

/** End one of a person's sessions, or all but the one `keepToken` names. The count ended. */
export async function endSessions(userId: number, which: { id: string } | { keepToken: string }): Promise<number> {
  const keep = 'keepToken' in which ? keys.session(digest(which.keepToken)).pk : null
  const gone = (await ofUser(userId, 'id' in which ? `session#${which.id}` : 'session#')).filter((s) => s.pk !== keep)
  await writeMany(gone.map((s) => ({ delete: { pk: s.pk, sk: s.sk } })))
  return gone.length
}

export async function team(): Promise<TeamRow | null> {
  const t = await get(keys.team)
  return t ? { id: t.id, slug: t.slug, name: t.name, createdAt: t.created } : null
}

export async function members(): Promise<MemberRow[]> {
  const rows = await partition('team', 'member#')
  const users = await getMany(rows.map((m) => keys.user(m.id)))
  const out: MemberRow[] = []
  rows.forEach((m, i) => {
    const u = users[i]
    if (u) out.push({ ...accountOf(u, m), joinedAt: m.created, lastSeenAt: u.seen ?? null })
  })
  return out.sort((a, b) => a.joinedAt - b.joinedAt || a.userId - b.userId)
}

/** Add a GitHub account to the team; false if it's a member already (its role is left alone). */
export async function addMember(profile: Profile, role: Role, by: Actor): Promise<boolean> {
  return retrying(async () => {
    const now = Date.now()
    let userId = await githubUser(profile.id)
    const known = userId !== null
    const [team, member = null] = await getMany([keys.team, ...(known ? [keys.member(userId!)] : [])])
    if (member) return false
    if (!known) userId = await newUserId()
    const id = userId!
    const items = known ? [] : [newIdentity(profile.id, id, now)]
    items.push(profileWrite(id, profile, now, false))
    if (!team) items.push(newTeam(by.login, now, role === 'owner' ? 1 : 0))
    else if (role === 'owner') items.push(owners(1))
    const at = items.length
    items.push(put({ ...keys.member(id), id, role, added_by: by.userId ?? undefined, created: now }, { condition: 'attribute_not_exists(#pk)' }))
    items.push(audited(by, 'member_added', profile.login, { github_id: profile.id, role }))
    try {
      await transact(items)
    } catch (e) {
      // Someone else added them a moment ago.
      if (e instanceof Cancelled && e.failed(at)) return false
      throw e
    }
    return true
  })
}

export async function setRole(userId: number, role: Role, by: Actor): Promise<void> {
  await retrying(async () => {
    const [member, user] = await getMany([keys.member(userId), keys.user(userId)])
    if (!member) throw new Error("That person isn't a member any more")
    const was = member.role as Role
    if (was === role) return
    const items = [update(keys.member(userId), 'SET #role = :role', { condition: '#role = :was AND #created = :created', values: { ':role': role, ':was': was, ':created': member.created } })]
    if (was === 'owner') items.push(owners(-1))
    if (role === 'owner') items.push(owners(1))
    items.push(audited(by, 'member_role', user?.login ?? String(userId), { from: was, to: role }))
    try {
      await transact(items)
    } catch (e) {
      if (e instanceof Cancelled && was === 'owner' && e.failed(1) && !e.failed(0)) throw new Error(NEEDS_OWNER)
      throw e
    }
  })
}

/** Take someone out of the team and end their sessions, their terminals' logins and the apps they connected. They can't sign in again until added. */
export async function removeMember(userId: number, by: Actor): Promise<void> {
  const removed = await retrying(async () => {
    const [member, user] = await getMany([keys.member(userId), keys.user(userId)])
    if (!member) return false
    const items = [remove(keys.member(userId), { condition: '#role = :was AND #created = :created', values: { ':was': member.role, ':created': member.created } })]
    if (member.role === 'owner') items.push(owners(-1))
    items.push(audited(by, 'member_removed', user?.login ?? String(userId), { role: member.role }))
    // Their name is free for whoever comes next, and their password isn't one any more.
    if (typeof user?.sign_in_name === 'string') {
      items.push(
        remove(keys.name(user.sign_in_name), { condition: 'attribute_not_exists(#pk) OR #id = :id', values: { ':id': userId } }),
        remove(keys.password(userId)),
        update(keys.user(userId), 'REMOVE #sign_in_name'),
      )
    }
    try {
      await transact(items)
    } catch (e) {
      if (e instanceof Cancelled && member.role === 'owner' && e.failed(1) && !e.failed(0)) throw new Error(NEEDS_OWNER)
      throw e
    }
    return true
  })
  if (!removed) return
  // They count for nothing once the membership is gone (none is older than a new one would be);
  // deleted so they don't linger. One made in the last second may be missed by the index.
  const left = (await Promise.all(['session#', 'token#', 'mcpgrant#'].map((kind) => ofUser(userId, kind)))).flat()
  await writeMany(left.map((s) => ({ delete: { pk: s.pk, sk: s.sk } })))
}

export async function renameTeam(name: string, by: Actor): Promise<void> {
  await retrying(async () => {
    const team = await get(keys.team)
    if (team?.name === name) return
    await transact([
      team ? update(keys.team, 'SET #name = :name', { condition: '#name = :was', values: { ':name': name, ':was': team.name } }) : newTeam(by.login, Date.now(), 0, name),
      audited(by, 'team_renamed', name),
    ])
  })
}
