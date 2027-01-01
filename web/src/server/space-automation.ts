import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { ScheduleList } from '../lib/data/types.ts'
import { TOPIC } from '../lib/jobs.ts'
import { branchProblem } from '../lib/git.ts'
import { ipv4, privateV4, privateV6 } from '../lib/addresses.ts'
import { SCHEDULE_KEY } from '../lib/schedules.ts'
import type { SpaceRole, SpaceView } from '../lib/spaces.ts'
import { directory, spaceMembershipCheck } from './space-directory.ts'
import { Cancelled, check, get, partition, put, remove, transact, ttl, update } from './web-table.ts'

export type AutomationGroup = 'schedules' | 'workflows' | 'queues' | 'deploy_hooks' | 'webhooks'
type Command =
  | 'schedule_run'
  | 'schedule_enable'
  | 'schedule_disable'
  | 'workflow_cancel'
  | 'workflow_rerun'
  | 'queue_retry'
  | 'deploy_hook_remove'
  | 'webhook_remove'
  | 'deploy_hook_create'
  | 'webhook_create'
  | 'webhook_test'
export type AutomationRow = {
  id: string
  projectId: string | null
  projectName: string | null
  name: string
  detail?: string
  status: 'active' | 'inactive' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'
  count?: number
  actions: Command[]
}
export type AutomationList = { sample: boolean; available: boolean; partial: boolean; rows: AutomationRow[]; create?: Command }
export type AutomationChange = {
  ok: boolean
  sample: boolean
  id?: string
  sent?: number
  status?: number | null
  callback?: string
  signingSecret?: string
}
type ProjectRecord = { id: string; name: string; pk: string; sk: string }
type Scope = { uid: string; space: { id: string; slug: string }; project: ProjectRecord | null; role: SpaceRole }
const GROUPS: AutomationGroup[] = ['schedules', 'workflows', 'queues', 'deploy_hooks', 'webhooks']
const COMMANDS: Record<Command, AutomationGroup> = {
  schedule_run: 'schedules',
  schedule_enable: 'schedules',
  schedule_disable: 'schedules',
  workflow_cancel: 'workflows',
  workflow_rerun: 'workflows',
  queue_retry: 'queues',
  deploy_hook_remove: 'deploy_hooks',
  webhook_remove: 'webhooks',
  deploy_hook_create: 'deploy_hooks',
  webhook_create: 'webhooks',
  webhook_test: 'webhooks',
}
const ERRORS = new Set(['forbidden', 'not_found', 'invalid_request', 'conflict', 'unavailable'])
const ADMINS = ['owner', 'admin'] as const
const ROLES = [...ADMINS, 'developer', 'viewer'] as const
const PROJ = /^prj-[a-f0-9]{32}$/
const RUN = /^wrun_[0-9A-Z]{26}$/
const REF = /^\d{13}-msg_[0-9A-Z]{26}-[0-9a-f]{16}$/
const HOOK = /^[a-f0-9]{12}$/
const MAX_PROJECTS = 12
const manageable = (role: SpaceRole) => role === 'owner' || role === 'admin'
const fail = (code: string): never => {
  throw new Error(code)
}
const fields = (project: ProjectRecord | null) => ({ projectId: project?.id ?? null, projectName: project?.name ?? null })

async function conditions(scope: Scope, projects: ProjectRecord[], writing = false) {
  return [
    await spaceMembershipCheck(scope.uid, scope.space.slug, writing ? ADMINS : ROLES),
    ...projects.map((p) => check({ pk: p.pk, sk: p.sk }, '#id = :id AND attribute_not_exists(#deleting)', { values: { ':id': p.id } })),
  ]
}

async function guard(scope: Scope, projects: ProjectRecord[], writing = false) {
  await transact(await conditions(scope, projects, writing))
}

function string(value: unknown, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) return fail('invalid_request')
  return value
}

const previewKey = (scope: Scope, project: ProjectRecord | null) => `space-automation-preview#${scope.space.id}#${project?.id ?? 'workspace'}`
type Preview = { name: string; detail?: string; status: AutomationRow['status']; count?: number; version?: string; removed?: boolean }
const example: Record<AutomationGroup, Preview> = {
  schedules: { name: 'daily-cleanup', detail: '0 5 * * * · UTC', status: 'active', count: 0 },
  workflows: { name: 'send-receipt', status: 'failed' },
  queues: { name: 'email-delivery', status: 'active', count: 2 },
  deploy_hooks: { name: 'content-published', detail: 'main', status: 'active' },
  webhooks: { name: 'deployment-notifications', detail: 'example.test', status: 'active' },
}
function validName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 64 || /[\u0000-\u001f\u007f]/u.test(name)) return fail('invalid_request')
  return name
}
function previewActions(group: AutomationGroup, status: Preview['status']): Command[] {
  switch (group) {
    case 'schedules':
      return ['schedule_run', status === 'active' ? 'schedule_disable' : 'schedule_enable']
    case 'workflows':
      return status === 'running' || status === 'waiting' ? ['workflow_cancel'] : ['workflow_rerun']
    case 'queues':
      return ['queue_retry']
    case 'deploy_hooks':
      return ['deploy_hook_remove']
    case 'webhooks':
      return ['webhook_remove']
  }
}
function previewRow(group: AutomationGroup, project: ProjectRecord | null, role: SpaceRole, id: string, value: Preview): AutomationRow {
  return {
    ...fields(project),
    id,
    name: value.name,
    detail: value.detail,
    status: value.status,
    count: value.count,
    actions: manageable(role) && (group !== 'queues' || (value.count ?? 0) > 0) ? previewActions(group, value.status) : [],
  }
}
async function previewList(scope: Scope, group: AutomationGroup, project: ProjectRecord | null) {
  const prefix = group + '#'
  const saved = await partition(previewKey(scope, project), prefix)
  const rows = new Map<string, Preview>([['example', example[group]]])
  for (const row of saved) rows.set(row.sk.slice(prefix.length), row as Preview)
  return [...rows].flatMap(([id, value]) => (value.removed ? [] : [previewRow(group, project, scope.role, id, value)]))
}

async function changePreview(scope: Scope, op: Command, group: AutomationGroup, data: Record<string, unknown>) {
  const p = scope.project
  const creating = op === 'deploy_hook_create' || op === 'webhook_create'
  const id = creating ? randomUUID() : string(data.target, /^[a-z0-9-]{1,64}$/)
  const key = { pk: previewKey(scope, p), sk: group + '#' + id }
  const snapshot = await get(key)
  const previous = (snapshot as Preview | null) ?? (id === 'example' ? example[group] : null)
  let value: Preview
  if (creating) {
    value = { name: validName(data.name), status: 'active', detail: op === 'deploy_hook_create' ? 'main' : 'example.test' }
  } else {
    if (!previous || previous.removed) return fail('not_found')
    if (!previewRow(group, p, scope.role, id, previous).actions.includes(op)) return fail('conflict')
    value = { ...previous }
    switch (op) {
      case 'schedule_run':
        value.count = (previous.count ?? 0) + 1
        break
      case 'schedule_enable':
        value.status = 'active'
        break
      case 'schedule_disable':
        value.status = 'inactive'
        break
      case 'workflow_cancel':
        value.status = 'cancelled'
        break
      case 'workflow_rerun':
        value.status = 'running'
        break
      case 'queue_retry':
        value.count = 0
        break
      case 'deploy_hook_remove':
      case 'webhook_remove':
        value.removed = true
        break
    }
  }
  await transact([
    await spaceMembershipCheck(scope.uid, scope.space.slug, ADMINS),
    ...(p ? [check({ pk: p.pk, sk: p.sk }, '#id = :id AND attribute_not_exists(#deleting)', { values: { ':id': p.id } })] : []),
    put(
      { ...key, ...value, version: randomUUID() },
      snapshot ? { condition: '#version = :old', values: { ':old': snapshot.version } } : { condition: 'attribute_not_exists(#pk)' },
    ),
  ])
  return { ok: true, sample: true }
}

async function liveList(scope: Scope, group: AutomationGroup, p: ProjectRecord): Promise<AutomationRow[]> {
  if (group === 'webhooks') return listWebhooks(scope, p)
  const { getProject, deployHooksOf } = await import('./state.ts')
  if (!(await getProject(p.id))) return []
  const base = fields(p)
  const actor = `workspace:${scope.uid}`
  const canWrite = manageable(scope.role)
  switch (group) {
    case 'schedules': {
      const { control } = await import('./control.ts')
      const r = await control<ScheduleList>({ action: 'schedules', op: 'list', project: p.id }, actor, 'dashboard', 'viewer')
      if (!r.ok || r.result.project !== p.id) return fail('unavailable')
      return r.result.schedules.map((s) => ({
        ...base,
        id: s.key,
        name: s.label,
        detail: `${s.expression} · ${s.timezone}`,
        status: s.active ? 'active' : 'inactive',
        actions: canWrite && SCHEDULE_KEY.test(s.key) ? ['schedule_run', s.on ? 'schedule_disable' : 'schedule_enable'] : [],
      }))
    }
    case 'workflows': {
      const { liveRuns } = await import('./jobs.ts')
      return (await liveRuns(p.id)).runs.map((r) => ({
        ...base,
        id: r.id,
        name: r.workflow,
        status: r.status,
        actions: !canWrite || !RUN.test(r.id) ? [] : r.status === 'running' || r.status === 'waiting' ? ['workflow_cancel'] : ['workflow_rerun'],
      }))
    }
    case 'queues': {
      const { liveTopics } = await import('./jobs.ts')
      return (await liveTopics(p.id)).topics.map((t) => ({
        ...base,
        id: t.name,
        name: t.name,
        status: 'active',
        count: t.gaveUp,
        actions: canWrite && t.gaveUp > 0 && TOPIC.test(t.name) ? ['queue_retry'] : [],
      }))
    }
    case 'deploy_hooks':
      return ((await deployHooksOf(p.id))?.hooks ?? []).map((h) => ({
        ...base,
        id: h.id,
        name: h.name,
        detail: h.branch,
        status: 'active',
        actions: canWrite && HOOK.test(h.id) ? ['deploy_hook_remove'] : [],
      }))
  }
}

async function changeLive(scope: Scope, op: Command, data: Record<string, unknown>) {
  const p = scope.project
  if (!p) return fail('invalid_request')
  const actor = `workspace:${scope.uid}`
  switch (op) {
    case 'webhook_create':
    case 'webhook_remove':
    case 'webhook_test':
      return changeWebhook(scope, p, op, data)
    case 'deploy_hook_create':
      return createDeployHook(scope, p, data)
    case 'schedule_run':
    case 'schedule_enable':
    case 'schedule_disable': {
      const key = string(data.target, SCHEDULE_KEY)
      const action = op === 'schedule_run' ? 'run' : op === 'schedule_enable' ? 'enable' : 'disable'
      const { control } = await import('./control.ts')
      // The VPS control process configures both Scheduler and SQS against its local endpoint.
      await guard(scope, [p], true)
      const result = await control<{ project: string }>({ action: 'schedules', op: action, project: p.id, key }, actor, 'dashboard', 'member')
      if (!result.ok || result.result.project !== p.id) return fail('unavailable')
      break
    }
    case 'workflow_cancel':
    case 'workflow_rerun': {
      const id = string(data.target, RUN)
      await guard(scope, [p], true)
      const { liveAsk, liveRun } = await import('./jobs.ts')
      const run = await liveRun(p.id, id)
      const running = run.status === 'running' || run.status === 'waiting'
      if ((op === 'workflow_cancel') !== running) return fail('conflict')
      await guard(scope, [p], true)
      if (!(await liveAsk(op === 'workflow_cancel' ? 'cancel' : 'rerun', p.id, id, actor, 'member')).asked) return fail('unavailable')
      break
    }
    case 'queue_retry': {
      const topic = string(data.target, TOPIC)
      await guard(scope, [p], true)
      const { liveTopic, liveResend } = await import('./jobs.ts')
      const queue = await liveTopic(p.id, topic, actor, 'member')
      const refs = queue.gaveUpList
        .map((message) => message.ref)
        .filter((ref) => REF.test(ref))
        .slice(0, 20)
      if (!refs.length) return fail('not_found')
      await guard(scope, [p], true)
      const result = await liveResend(p.id, topic, refs, actor, 'member')
      return { ok: true, sample: false, sent: result.sent }
    }
    case 'deploy_hook_remove': {
      const id = string(data.target, HOOK)
      await guard(scope, [p], true)
      const { control } = await import('./control.ts')
      const result = await control({ action: 'deploy_hooks', op: 'remove', project: p.id, id }, actor, 'dashboard', 'member')
      if (!result.ok) return fail('unavailable')
      await transact([...(await conditions(scope, [p], true)), remove(deployBinding(scope.space.id, p.id, id))])
      await import('./state.ts').then((state) => state.refresh()).catch(() => {})
      break
    }
    default:
      return fail('unavailable')
  }
  return { ok: true, sample: false }
}

export async function handleAutomation(view: SpaceView, data: Record<string, unknown>): Promise<AutomationList | AutomationChange> {
  try {
    if (!view.current || (data.slug !== undefined && data.slug !== view.current.slug)) return fail('forbidden')
    const { user, current } = await directory(view.user.id, view.current.slug)
    if (!current || current.id !== view.current.id) return fail('forbidden')
    const sample = process.env.ORBIT_DATA === 'sample'
    const op = data.op
    const group = GROUPS.find((g) => g === op)
    const command = typeof op === 'string' && Object.hasOwn(COMMANDS, op) ? (op as Command) : null
    if (!group && !command) return fail('invalid_request')
    if (command && !manageable(current.role)) return fail('forbidden')
    const id = data.id === undefined ? null : string(data.id, PROJ)
    const pk = 'workspace-projects#' + current.id
    const projects = (await partition(pk, 'project#')).filter(
      (p) => p.pk === pk && typeof p.id === 'string' && PROJ.test(p.id) && p.sk === 'project#' + p.name,
    ) as ProjectRecord[]
    const project = id ? (projects.find((p) => p.id === id) ?? null) : null
    if (id && !project) return fail('not_found')
    const scope = { uid: user.id, space: current, project, role: current.role }
    if (command) {
      if (!project && (!sample || COMMANDS[command] !== 'webhooks')) return fail('invalid_request')
      if (COMMANDS[command] === 'schedules') string(data.target, SCHEDULE_KEY)
      return await (sample ? changePreview(scope, command, COMMANDS[command], data) : changeLive(scope, command, data))
    }
    if (!group) return fail('invalid_request')
    const selected = project ? [project] : projects.slice(0, MAX_PROJECTS)
    await guard(scope, selected)
    const read = (p: ProjectRecord) => (sample ? previewList(scope, group, p) : liveList(scope, group, p))
    const results = await Promise.allSettled(selected.map(read))
    const rows = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
    if (sample && group === 'webhooks' && !project) rows.unshift(...(await previewList(scope, group, null)))
    let create: Command | undefined
    if (manageable(current.role)) {
      if (group === 'webhooks' && (sample || project)) create = 'webhook_create'
      if (group === 'deploy_hooks' && project && (sample || (await canCreateDeployHook(project)))) create = 'deploy_hook_create'
    }
    return {
      sample,
      available: !results.length || results.some((r) => r.status === 'fulfilled'),
      rows,
      partial: (!project && projects.length > MAX_PROJECTS) || results.some((r) => r.status === 'rejected'),
      ...(create ? { create } : {}),
    } satisfies AutomationList
  } catch (error) {
    if (error instanceof Cancelled) return fail('conflict')
    if (error instanceof Error && error.message === 'Not found') return fail('not_found')
    if (error instanceof Error && ERRORS.has(error.message)) throw error
    return fail('unavailable')
  }
}

const NEW = { condition: 'attribute_not_exists(#pk)' }
const HASH = /^[a-f0-9]{64}$/
const HOOK_SECRET = /^[a-f0-9]{40}$/
const deployBinding = (space: string, project: string, hook: string) => ({ pk: `space-deploy-hooks#${space}#${project}`, sk: hook })
const digest = (secret: string) => createHash('sha256').update(secret).digest('hex')
const CALLBACK_BASE = '/api/workspaces'
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })

async function canCreateDeployHook(p: ProjectRecord) {
  try {
    const { consoleOrigin } = await import('./site.ts')
    if (!consoleOrigin?.startsWith('https://')) return false
    return (await (await import('./state.ts')).deployHooksOf(p.id))?.connected === true
  } catch {
    return false
  }
}

async function createDeployHook(scope: Scope, project: ProjectRecord, data: Record<string, unknown>) {
  const name = validName(data.name)
  const branch = data.branch
  if (branch !== undefined && (typeof branch !== 'string' || !branch || branchProblem(branch))) return fail('invalid_request')
  const { consoleOrigin } = await import('./site.ts')
  if (!consoleOrigin?.startsWith('https://')) return fail('unavailable')
  const { control } = await import('./control.ts')
  const actor = `workspace:${scope.uid}`
  await guard(scope, [project], true)
  const result = await control<{ project: string; hook: { id: string }; secret: string }>(
    { action: 'deploy_hooks', op: 'create', project: project.id, name, ...(branch === undefined ? {} : { branch }) },
    actor,
    'dashboard',
    'member',
  )
  if (!result.ok || result.result.project !== project.id || !HOOK.test(result.result.hook?.id) || !HOOK_SECRET.test(result.result.secret))
    return fail('unavailable')
  const {
    secret,
    hook: { id },
  } = result.result
  try {
    const guards = await conditions(scope, [project], true)
    await transact([
      ...guards,
      put(
        {
          ...deployBinding(scope.space.id, project.id, id),
          uid: scope.uid,
          digest: digest(secret),
          membership: guards[0].ConditionCheck?.Key?.sk?.S,
        },
        NEW,
      ),
    ])
  } catch (error) {
    await control({ action: 'deploy_hooks', op: 'remove', project: project.id, id }, actor, 'dashboard', 'member').catch(() => {})
    throw error
  }
  await import('./state.ts').then((state) => state.refresh()).catch(() => {})
  return { ok: true, sample: false, id, callback: `${consoleOrigin}${CALLBACK_BASE}/${scope.space.slug}/deploy-hooks/${project.id}/${id}/${secret}` }
}

/** Mount before session redirects. POST /api/workspaces/:slug/deploy-hooks/:project/:hook/:secret. */
export async function handleDeployHookCallback(request: Request, slug: string, projectId: string, hook: string, secret: string): Promise<Response> {
  const missing = () => reply(404, { error: 'not_found' })
  if (request.method !== 'POST') return reply(405, { error: 'invalid_request' })
  if (
    process.env.ORBIT_DATA === 'sample' ||
    !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug) ||
    !PROJ.test(projectId) ||
    !HOOK.test(hook) ||
    !HOOK_SECRET.test(secret)
  )
    return missing()
  let authorized = false
  try {
    const space = await get({ pk: 'spaces-space#' + slug, sk: 'space' })
    if (!space || typeof space.id !== 'string' || space.slug !== slug) return missing()
    const key = deployBinding(space.id, projectId, hook)
    const binding = await get(key)
    if (
      !binding ||
      typeof binding.digest !== 'string' ||
      !HASH.test(binding.digest) ||
      typeof binding.uid !== 'string' ||
      !timingSafeEqual(Buffer.from(binding.digest, 'hex'), Buffer.from(digest(secret), 'hex'))
    )
      return missing()
    const membership = await spaceMembershipCheck(binding.uid, slug, ADMINS)
    if (!binding.membership || membership.ConditionCheck?.Key?.sk?.S !== binding.membership) return missing()
    const pk = 'workspace-projects#' + space.id
    const project = (await partition(pk, 'project#')).find((p) => p.pk === pk && p.id === projectId && p.sk === 'project#' + p.name)
    if (!project) return missing()
    const hour = Math.floor(Date.now() / 3_600_000)
    await transact([
      membership,
      check({ pk, sk: project.sk }, '#id = :id AND attribute_not_exists(#deleting)', { values: { ':id': projectId } }),
      check(key, '#digest = :digest AND #membership = :membership', { values: { ':digest': binding.digest, ':membership': binding.membership } }),
      update({ pk: 'space-deploy-hook-rate#' + space.id + '#' + projectId, sk: String(hour) }, 'ADD #n :one SET #ttl = :ttl', {
        condition: 'attribute_not_exists(#n) OR #n < :max',
        values: { ':one': 1, ':max': 60, ':ttl': ttl((hour + 2) * 3_600_000) },
      }),
    ])
    authorized = true
    const { control } = await import('./control.ts')
    const result = await control<{ project: string; id?: string; skipped?: string }>(
      { action: 'deploy_hook', project: projectId, id: hook, secret, no_cache: false },
      'workspace:' + binding.uid,
      null,
    )
    if (!result.ok || result.result.project !== projectId) return reply(503, { error: 'unavailable' })
    if (result.result.id && /^[a-f0-9]{8}$/.test(result.result.id)) return reply(202, { id: result.result.id })
    return result.result.skipped ? reply(200, { skipped: true }) : reply(503, { error: 'unavailable' })
  } catch (error) {
    if (error instanceof Cancelled && error.failed(3) && ![0, 1, 2].some((i) => error.failed(i))) return reply(429, { error: 'conflict' })
    return authorized ? reply(503, { error: 'unavailable' }) : missing()
  }
}

export const WORKSPACE_WEBHOOK_EVENTS = [
  'deployment.created',
  'deployment.succeeded',
  'deployment.error',
  'deployment.canceled',
  'deployment.promoted',
  'deployment.rollback',
] as const
const webhookPartition = (space: string, project: string) => `space-webhooks#${space}#${project}`
const nativeWebhook = (id: string) => ({ pk: 'notify', sk: 'webhook#' + id })
function boundWebhook(row: Record<string, unknown> | null, scope: Scope, p: ProjectRecord, id: string) {
  return row?.id === id && row.space === scope.space.id && row.project === p.id
}

async function listWebhooks(scope: Scope, p: ProjectRecord): Promise<AutomationRow[]> {
  return (await partition(webhookPartition(scope.space.id, p.id), 'hook#')).flatMap((row) => {
    if (!HOOK.test(row.id) || row.sk !== 'hook#' + row.id || !boundWebhook(row, scope, p, row.id)) return []
    return [
      {
        ...fields(p),
        id: row.id,
        name: row.name,
        detail: row.host,
        status: 'active',
        actions: manageable(scope.role) ? ['webhook_test', 'webhook_remove'] : [],
      },
    ]
  })
}

function webhookDestination(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return fail('invalid_request')
  }
  const host = url.hostname.replace(/\.$/, '')
  const v4 = ipv4(host)
  if (
    raw.length > 2048 ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    (v4
      ? privateV4(v4)
      : host.startsWith('[')
        ? privateV6(host.slice(1, -1))
        : !host.includes('.') || /(?:^|\.)(localhost|local|internal|home\.arpa)$/.test(host))
  )
    return fail('invalid_request')
  return url
}

async function changeWebhook(
  scope: Scope,
  p: ProjectRecord,
  op: 'webhook_create' | 'webhook_remove' | 'webhook_test',
  data: Record<string, unknown>,
) {
  const pk = webhookPartition(scope.space.id, p.id)
  const limit = { pk, sk: 'count' }
  if (op === 'webhook_create') {
    const name = validName(data.name)
    const url = typeof data.url === 'string' ? data.url.trim() : ''
    const destination = webhookDestination(url)
    const events =
      data.events === undefined
        ? ['deployment.succeeded', 'deployment.error']
        : Array.isArray(data.events) &&
            data.events.length > 0 &&
            data.events.length <= WORKSPACE_WEBHOOK_EVENTS.length &&
            data.events.every((e) => WORKSPACE_WEBHOOK_EVENTS.some((allowed) => allowed === e))
          ? [...new Set(data.events as string[])]
          : fail('invalid_request')
    const id = randomBytes(6).toString('hex')
    const signingSecret = randomBytes(32).toString('hex')
    const [{ EncryptCommand, KMSClient }, { client }] = await Promise.all([import('@aws-sdk/client-kms'), import('./aws.ts')])
    const encrypted = await client(KMSClient).send(
      new EncryptCommand({
        KeyId: 'alias/orbit-notify',
        Plaintext: Buffer.from(signingSecret),
        EncryptionContext: { orbit: 'webhook-secret', webhook: id },
      }),
    )
    if (!encrypted.CiphertextBlob) return fail('unavailable')
    const bound = { id, space: scope.space.id, project: p.id }
    // The native delivery index is never queried by workspace handlers. Each bound item
    // selects one immutable project and only deployment events, whose producers include the project.
    await transact([
      ...(await conditions(scope, [p], true)),
      update(limit, 'ADD #total :one', {
        condition: 'attribute_not_exists(#total) OR #total < :limit',
        values: { ':one': 1, ':limit': 20 },
      }),
      put({ pk, sk: 'hook#' + id, ...bound, name, host: destination.host }, NEW),
      put(
        {
          ...nativeWebhook(id),
          ...bound,
          url,
          events,
          projects: [p.id],
          secret: Buffer.from(encrypted.CiphertextBlob).toString('base64'),
          created_at: Date.now(),
          created_by: 'workspace:' + scope.uid,
        },
        NEW,
      ),
    ])
    return { ok: true, sample: false, id, signingSecret }
  }
  const id = string(data.target, HOOK)
  const index = { pk, sk: 'hook#' + id }
  const target = nativeWebhook(id)
  if (!boundWebhook(await get(index), scope, p, id)) return fail('not_found')
  const binding = {
    condition: '#space = :space AND #project = :project AND #id = :id',
    values: { ':space': scope.space.id, ':project': p.id, ':id': id },
  }
  const guards = await conditions(scope, [p], true)
  if (op === 'webhook_remove') {
    await transact([
      ...guards,
      remove(index, binding),
      remove(target, binding),
      update(limit, 'ADD #total :minus', {
        condition: '#total > :zero',
        values: { ':minus': -1, ':zero': 0 },
      }),
    ])
    return { ok: true, sample: false }
  }
  await transact([
    ...guards,
    check(index, binding.condition, { values: binding.values }),
    check(target, binding.condition, { values: binding.values }),
  ])
  const { askNotifier } = await import('./notifier.ts')
  const result = await askNotifier<{ ok?: boolean; status?: number }>({ kind: 'test_webhook', webhook: id })
  return {
    ok: result.ok === true,
    sample: false,
    status: typeof result.status === 'number' && result.status >= 100 && result.status <= 599 ? result.status : null,
  }
}
