import { createHash } from 'node:crypto'
import type { SpaceView } from '../lib/spaces.ts'
import { directory, spaceMembershipCheck } from './space-directory.ts'
import { Cancelled, check, get, getMany, newest, partition, transact, ttl, update, type Item, type Key } from './web-table.ts'

export type NoticeCategory = 'projects' | 'deployments' | 'access' | 'automation'
export type NoticeStatus = 'inbox' | 'unread' | 'archived'
export type NoticeFilters = { status: NoticeStatus; category: NoticeCategory | 'all'; project: string }
export type Notice = {
  id: string
  at: number
  category: NoticeCategory
  action: string
  actor: string
  project: string | null
  projectId: string | null
  read: boolean
  archived: boolean
}
export type NoticeFeed = {
  sample: boolean
  filters: NoticeFilters
  enabled: Record<NoticeCategory, boolean>
  unread: number
  notices: Notice[]
}
type Project = Key & { id: string; name: string; created: number }
type Event = Omit<Notice, 'read' | 'archived'> & { source: Key }
type Op = 'readAll' | 'list' | 'filter' | 'category' | 'read' | 'unread' | 'archive' | 'restore'

const ACTIVITY: Record<string, NoticeCategory> = {
  project: 'projects',
  deleteProject: 'projects',
  rename: 'projects',
  config: 'projects',
  git: 'projects',
  storage: 'projects',
  network: 'projects',
  hosts: 'projects',
  domain: 'projects',
  verifyDomain: 'projects',
  releases: 'deployments',
  upload: 'deployments',
  invite: 'access',
  role: 'access',
  remove: 'access',
  leave: 'access',
  automation: 'automation',
}
const CATEGORIES = ['projects', 'deployments', 'access', 'automation'] as const
const STATUSES = ['inbox', 'unread', 'archived'] as const
const OPS = new Set<Op>(['readAll', 'list', 'filter', 'category', 'read', 'unread', 'archive', 'restore'])
const ERRORS = new Set(['forbidden', 'not_found', 'invalid_request', 'conflict', 'unavailable'])
const ROLES = ['owner', 'admin', 'developer', 'viewer'] as const
const PROJECT = /^prj-[a-f0-9]{32}$/
const NOTICE = /^[a-f0-9]{64}$/
const MAX_AGE = 30 * 86_400_000
const fail = (code: string): never => {
  throw new Error(code)
}

function projectCheck(p: Project) {
  return check({ pk: p.pk, sk: p.sk }, '#id = :id', { values: { ':id': p.id } })
}

function statusOf(value: unknown): NoticeStatus | undefined {
  return STATUSES.find((s) => s === value)
}
function categoryOf(value: unknown): NoticeCategory | undefined {
  return CATEGORIES.find((c) => c === value)
}
const enabledField = (category: NoticeCategory) => 'enabled_' + category

function payloadText(value: unknown, size: number): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/gu, '').slice(0, size) : ''
}

/** Same source and retention as activity(). The raw item key distinguishes simultaneous changes. */
async function events(space: string, projects: Project[]): Promise<Event[]> {
  const pk = 'space-events#' + space
  const byName = new Map(projects.map((project) => [project.name, project]))
  const byId = new Map(projects.map((project) => [project.id, project]))
  const cutoff = Date.now() - MAX_AGE
  return (await newest(pk, 100)).flatMap((row): Event[] => {
    const { sk, at, action } = row
    if (
      typeof sk !== 'string' ||
      !Number.isSafeInteger(at) ||
      at <= cutoff ||
      at > Date.now() ||
      typeof action !== 'string' ||
      !Object.hasOwn(ACTIVITY, action)
    )
      return []
    const name = typeof row.project === 'string' ? row.project : null
    const legacy = name === null ? undefined : byName.get(name)
    // New rows carry the immutable project ID. Only old rows may use a name and creation time.
    const project =
      row.projectId !== undefined
        ? typeof row.projectId === 'string'
          ? byId.get(row.projectId)
          : undefined
        : legacy && at > legacy.created
          ? legacy
          : undefined
    return [
      {
        id: createHash('sha256')
          .update(space + '\0' + sk)
          .digest('hex'),
        source: { pk, sk },
        at,
        action,
        category: ACTIVITY[action],
        actor: payloadText(row.actor, 80),
        project: project?.name ?? (name === null ? null : payloadText(name, 40)),
        projectId: project?.id ?? null,
      },
    ]
  })
}

const inProject = (event: Event, id: string) => id === 'all' || (id === 'workspace' ? event.project === null : event.projectId === id)
const stateKey = (pk: string, id: string): Key => ({ pk, sk: 'state#' + id })

export async function handleNotices(view: SpaceView, data: Record<string, unknown>) {
  try {
    if (!view.current || (data.slug !== undefined && data.slug !== view.current.slug)) return fail('forbidden')
    const { user, current } = await directory(view.user.id, view.current.slug)
    if (!current || current.id !== view.current.id) return fail('forbidden')
    const op = data.op as Op
    if (!OPS.has(op)) return fail('invalid_request')
    if (data.id !== undefined && (typeof data.id !== 'string' || !PROJECT.test(data.id))) return fail('invalid_request')
    const projectPartition = 'workspace-projects#' + current.id
    const projects = (await partition(projectPartition, 'project#')).filter(
      (p) =>
        p.pk === projectPartition &&
        typeof p.name === 'string' &&
        p.sk === 'project#' + p.name &&
        typeof p.id === 'string' &&
        PROJECT.test(p.id) &&
        Number.isSafeInteger(p.created),
    ) as Project[]
    const resolved = data.id === undefined ? null : projects.find((p) => p.id === data.id)
    if (data.id !== undefined && !resolved) return fail('not_found')

    const pk = 'space-notices#' + current.id + '#' + user.id
    const pref = { pk, sk: 'prefs' }
    const member = () => spaceMembershipCheck(user.id, current.slug, ROLES)
    if (op === 'filter' || op === 'category') {
      const values: Record<string, unknown> = {}
      const names: Record<string, string> = {}
      const assignments: string[] = []
      function field(key: string, value: unknown) {
        const alias = 'f' + assignments.length
        names['#' + alias] = key
        values[':' + alias] = value
        assignments.push('#' + alias + ' = :' + alias)
      }
      let filterProject: Project | undefined
      if (op === 'category') {
        const category = categoryOf(data.category)
        if (!category || typeof data.enabled !== 'boolean') return fail('invalid_request')
        field(enabledField(category), data.enabled)
      } else {
        if (data.status !== undefined) {
          const status = statusOf(data.status)
          if (!status) return fail('invalid_request')
          field('status', status)
        }
        if (data.category !== undefined) {
          const category = data.category === 'all' ? 'all' : categoryOf(data.category)
          if (!category) return fail('invalid_request')
          field('category', category)
        }
        if (data.project !== undefined) {
          if (resolved) return fail('invalid_request')
          if (data.project !== 'all' && data.project !== 'workspace') {
            if (typeof data.project !== 'string' || !PROJECT.test(data.project)) return fail('invalid_request')
            filterProject = projects.find((p) => p.id === data.project)
            if (!filterProject) return fail('not_found')
          }
          field('project', data.project)
        }
      }
      if (!assignments.length) return fail('invalid_request')
      const target = filterProject ?? resolved
      await transact([await member(), ...(target ? [projectCheck(target)] : []), update(pref, 'SET ' + assignments.join(', '), { names, values })])
      return { ok: true }
    }

    if (op !== 'list' && op !== 'readAll' && (typeof data.target !== 'string' || !NOTICE.test(data.target))) return fail('invalid_request')
    const recent = await events(current.id, projects)
    if (op !== 'list' && op !== 'readAll') {
      const notice = recent.find((event) => event.id === data.target && (!resolved || event.projectId === resolved.id))
      if (!notice) return fail('not_found')
      const project = resolved ?? projects.find((p) => p.id === notice.projectId)
      const field = op === 'read' || op === 'unread' ? '#read' : '#archived'
      await transact([
        await member(),
        ...(project ? [projectCheck(project)] : []),
        check(notice.source, '#at = :at AND #action = :action', { values: { ':at': notice.at, ':action': notice.action } }),
        update(stateKey(pk, notice.id), `SET ${field} = :value, #ttl = :ttl`, {
          values: { ':value': op === 'read' || op === 'archive', ':ttl': ttl(notice.at + MAX_AGE) },
        }),
      ])
      return { ok: true }
    }

    const settings: Item = (await get(pref)) ?? {}
    const savedProject = settings.project === 'workspace' || projects.some((p) => p.id === settings.project) ? String(settings.project) : 'all'
    const filters: NoticeFilters =
      data.inbox === true || op === 'readAll'
        ? { status: 'inbox', category: 'all', project: resolved?.id ?? 'all' }
        : {
            status: statusOf(settings.status) ?? 'inbox',
            category: categoryOf(settings.category) ?? 'all',
            project: resolved?.id ?? savedProject,
          }
    const enabled = Object.fromEntries(CATEGORIES.map((c) => [c, settings[enabledField(c)] !== false])) as NoticeFeed['enabled']
    const matching = recent.filter(
      (event) => enabled[event.category] && inProject(event, filters.project) && (filters.category === 'all' || event.category === filters.category),
    )
    const flags = await getMany(matching.map((event) => stateKey(pk, event.id)))
    const notices = matching.map(({ source: _source, ...event }, i) => ({
      ...event,
      read: flags[i]?.read === true,
      archived: flags[i]?.archived === true,
    }))
    if (op === 'readAll') {
      const unread = notices.filter((n) => !n.read && !n.archived)
      for (let i = 0; i < unread.length; i += 20) {
        await transact([
          await member(),
          ...(resolved ? [projectCheck(resolved)] : []),
          ...unread
            .slice(i, i + 20)
            .map((n) => update(stateKey(pk, n.id), 'SET #read = :yes, #ttl = :ttl', { values: { ':yes': true, ':ttl': ttl(n.at + MAX_AGE) } })),
        ])
      }
      return { ok: true }
    }
    return {
      sample: process.env.ORBIT_DATA === 'sample',
      filters,
      enabled,
      unread: notices.filter((n) => !n.read && !n.archived).length,
      notices: notices.filter((n) => (filters.status === 'archived' ? n.archived : !n.archived && (filters.status !== 'unread' || !n.read))),
    } satisfies NoticeFeed
  } catch (error) {
    if (error instanceof Cancelled) return fail('conflict')
    if (error instanceof Error && ERRORS.has(error.message)) throw error
    return fail('unavailable')
  }
}
