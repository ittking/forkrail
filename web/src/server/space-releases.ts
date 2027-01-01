import { buildsUnavailable } from './place.ts'
import { randomUUID } from 'node:crypto'
import type { SpaceProject, SpaceRole, SpaceView } from '../lib/spaces.ts'
import { control, type ControlRequest } from './control.ts'
import { isSample } from './place.ts'
import { listSpaceDeployments } from './space-deploy.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { listProjects } from './space-projects.ts'
import { Cancelled, check, get, put, transact, update } from './web-table.ts'

const READ = ['owner', 'admin', 'developer', 'viewer'] as const
const BUILD = ['owner', 'admin', 'developer'] as const
const PUBLISH = ['owner', 'admin'] as const
const operations = ['list', 'detail', 'logs', 'cancel', 'redeploy', 'promote', 'rollback'] as const
type Operation = (typeof operations)[number]
type Action = Exclude<Operation, 'list' | 'detail' | 'logs'>
type Scope = NonNullable<SpaceView['current']>
const problems = new Set(['forbidden', 'not_found', 'invalid_request', 'conflict', 'unavailable'])
const can = (roles: readonly SpaceRole[], role: SpaceRole) => roles.includes(role)
const projectKey = (scope: Scope, project: SpaceProject) => ({ pk: `workspace-projects#${scope.id}`, sk: `project#${project.name}` })
const sampleKey = (project: SpaceProject, sk: string) => ({ pk: `space-deploy-sample#${project.id}`, sk })

function requireId(value: unknown, pattern: RegExp, length: number): string {
  if (typeof value !== 'string' || value.length !== length || !pattern.test(value)) throw new Error('invalid_request')
  return value
}

async function authorize(view: SpaceView, scope: Scope, roles: readonly SpaceRole[], project?: SpaceProject) {
  const membership = await spaceMembershipCheck(view.user.id, scope.slug, roles)
  const values = membership.ConditionCheck?.ExpressionAttributeValues
  if (values?.[':space']?.S !== scope.id) throw new Error('forbidden')
  const projectCheck = project && check(projectKey(scope, project), '#id = :id', { values: { ':id': project.id } })
  try {
    await transact(projectCheck ? [membership, projectCheck] : [membership])
  } catch (e) {
    if (e instanceof Cancelled) throw new Error(e.failed(0) ? 'forbidden' : e.failed(1) ? 'not_found' : 'conflict')
    throw e
  }
  return { membership, projectCheck: projectCheck!, role: values?.[':role']?.S as SpaceRole }
}

async function sampleRelease(project: SpaceProject, id: string) {
  const key = sampleKey(project, 'deployment#' + id)
  const item = await get(key)
  if (!item || item.sample !== true || item.project !== project.id || item.id !== id || item.state !== 'ready' || !Number.isFinite(item.created))
    throw new Error('not_found')
  return { key, created: Number(item.created), published: item.published === true }
}

async function releases(view: SpaceView, data: Record<string, unknown>) {
  const scope = view.current
  if (!scope) throw new Error('forbidden')
  const op = operations.find((item) => item === data.op)
  if (!op) throw new Error('invalid_request')
  const roles = op === 'promote' || op === 'rollback' ? PUBLISH : op === 'list' || op === 'detail' ? READ : BUILD
  await authorize(view, scope, roles)
  const id = data.id === undefined && op === 'list' ? undefined : requireId(data.id, /^prj-[a-f0-9]{32}$/, 36)
  const projects = (await listProjects(scope)).filter((p) => p.id.length === 36 && /^prj-[a-f0-9]{32}$/.test(p.id))
  const project = id ? projects.find((p) => p.id === id) : undefined
  if (id && !project) throw new Error('not_found')

  if (op === 'list') {
    if (project) await authorize(view, scope, roles, project)
    const selected = project ? [project] : projects
    const items = (
      await Promise.all(
        selected.map(async (p) => {
          const rows = await listSpaceDeployments(p)
          return rows.map((row) => ({ ...row, projectId: p.id, projectName: p.name }))
        }),
      )
    )
      .flat()
      .sort((a, b) => b.created - a.created)
    return { items, sample: isSample }
  }

  if (!project) throw new Error('invalid_request')
  const deployment = isSample ? requireId(data.deployment, /^sample-[a-f0-9]{32}$/, 39) : requireId(data.deployment, /^[a-f0-9]{8}$/, 8)
  const after = data.after ?? 0
  if (op === 'logs' && (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0 || after > 1_000_000)) {
    throw new Error('invalid_request')
  }
  const authorized = await authorize(view, scope, roles, project)
  const role = authorized.role

  if (isSample) {
    const row = await sampleRelease(project, deployment)
    const currentKey = sampleKey(project, 'active')
    const active = await get(currentKey)
    const current = active?.id === deployment
    const actions: Action[] = [
      ...(can(BUILD, role) ? ['redeploy' as const] : []),
      ...(can(PUBLISH, role) && !current ? [row.published ? ('rollback' as const) : ('promote' as const)] : []),
    ]
    if (op === 'detail')
      return { id: deployment, state: 'ready', created: row.created, target: 'production', current, sample: true, actions, logs: can(BUILD, role) }
    if (op === 'logs') return { lines: [], more: false, complete: true, sample: true }
    if (!actions.includes(op)) throw new Error('conflict')
    const stillOurs = check(row.key, '#sample = :sample AND #project = :project AND #id = :id AND #state = :ready', {
      values: { ':sample': true, ':project': project.id, ':id': deployment, ':ready': 'ready' },
    })
    const checks = [authorized.membership, authorized.projectCheck]
    if (op === 'redeploy') {
      const fresh = 'sample-' + randomUUID().replaceAll('-', '')
      await transact([
        ...checks,
        stillOurs,
        put(
          {
            ...sampleKey(project, 'deployment#' + fresh),
            id: fresh,
            project: project.id,
            sample: true,
            state: 'ready',
            created: Date.now(),
          },
          { condition: 'attribute_not_exists(#pk)' },
        ),
      ])
      return { id: fresh, sample: true }
    }
    await transact([
      ...checks,
      update(row.key, 'SET #published = :yes', {
        condition: stillOurs.ConditionCheck!.ConditionExpression,
        values: { ':sample': true, ':project': project.id, ':id': deployment, ':ready': 'ready', ':yes': true },
      }),
      put(
        { ...currentKey, id: deployment },
        active ? { condition: '#id = :old', values: { ':old': active.id } } : { condition: 'attribute_not_exists(#pk)' },
      ),
    ])
    return { id: deployment, sample: true }
  }

  const state = await import('./state.ts')
  const record = await state.freshRecord(deployment)
  if (!record || record.id !== deployment || record.project !== project.id) throw new Error('not_found')
  const row = (await state.deploymentsOf(project.id)).find((d) => d.id === deployment && d.project === project.id)
  if (!row) throw new Error('not_found')
  const status = state.statusNow(record)
  const running = status === 'queued' || status === 'building'
  const actions: Action[] = []
  if (can(BUILD, role) && running) actions.push('cancel')
  if (can(BUILD, role) && !buildsUnavailable() && !running && record.upload) actions.push('redeploy')
  if (can(PUBLISH, role) && status === 'ready' && !row.current && row.target === 'production') {
    actions.push(row.staged ? 'promote' : 'rollback')
  }

  if (op === 'detail')
    return {
      id: deployment,
      state: status,
      created: row.createdAt,
      target: row.target,
      current: row.current,
      sample: false,
      actions,
      logs: can(BUILD, role) && !!record.log,
      readyAt: row.readyAt,
      runtime: row.runtime,
    }
  if (op === 'logs') {
    const { buildLog } = await import('./builds.ts')
    const page = await buildLog(deployment, Number(after))
    const confirmed = await state.freshRecord(deployment)
    if (confirmed?.id !== deployment || confirmed.project !== project.id) throw new Error('not_found')
    await authorize(view, scope, roles, project)
    const clipped = page.lines.slice(0, 100)
    return {
      lines: clipped.map(({ seq, t, stream, text }) => ({ seq, t, stream, text: text.slice(0, 4000) })),
      more: page.more || page.lines.length > clipped.length,
      complete: page.complete && page.lines.length === clipped.length,
      sample: false,
    }
  }
  if (!actions.includes(op)) throw new Error('conflict')

  // The control service is separate from web-table. Check authorization and the exact project row
  // again immediately before issuing the native action. Never send labels, hosts or client options.
  await authorize(view, scope, roles, project)
  const request: ControlRequest =
    op === 'rollback'
      ? { action: 'rollback', project: project.id, to: deployment }
      : op === 'promote'
        ? { action: 'promote', id: deployment, preview_env: 'refuse' }
        : op === 'cancel'
          ? { action: 'build_cancel', id: deployment }
          : { action: 'redeploy', id: deployment, production: true, skip_domain: true }
  const result = await control<{ id?: string; project?: string; production?: string }>(request, `workspace:${view.user.id}`, 'dashboard', 'member')
  if (!result.ok) throw new Error('conflict')
  if (result.result.project !== undefined && result.result.project !== project.id) throw new Error('unavailable')
  if (op === 'redeploy' && (!result.result.id || result.result.id.length !== 8 || !/^[a-f0-9]{8}$/.test(result.result.id)))
    throw new Error('unavailable')
  state.refresh()
  return { id: op === 'redeploy' ? result.result.id : deployment, sample: false }
}

export async function handleReleases(view: SpaceView, data: Record<string, unknown>) {
  try {
    return await releases(view, data)
  } catch (e) {
    if (e instanceof Cancelled) throw new Error(e.failed(0) ? 'forbidden' : e.failed(1) ? 'not_found' : 'conflict')
    if (e instanceof Error && problems.has(e.message)) throw e
    throw new Error('unavailable')
  }
}
