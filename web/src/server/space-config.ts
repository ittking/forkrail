import type { SpaceView } from '../lib/spaces.ts'
import type { ControlRequest } from './control.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { check, get, partition, put, remove, transact } from './web-table.ts'

type Target = 'production' | 'preview' | 'development'
const allowed = new Set(['production', 'preview', 'development'])
const sample = process.env.ORBIT_DATA === 'sample'
function invalid(): never {
  throw new Error('invalid_request')
}
function string(input: unknown, max = 256) {
  if (typeof input !== 'string' || input.length > max || /[\x00-\x1f]/.test(input)) invalid()
  return input.trim()
}
function number(input: unknown, min: number, max: number) {
  if (input === null) return null
  if (typeof input !== 'number' || !Number.isInteger(input) || input < min || input > max) invalid()
  return input
}

// Never return a variable value, even for development. Preview stores only names.
export async function handleConfig(view: SpaceView, data: Record<string, unknown>) {
  const space = view.current!
  const project = view.projects.find((p) => p.id === data.id)
  if (!project) throw new Error('not_found')
  const pk = 'space-config#' + space.id + '#' + project.id
  const runtime = { pk, sk: 'runtime' }
  if (data.op === 'list') {
    if (sample) {
      const vars = await partition(pk, 'env#')
      return {
        variables: vars.map((v) => ({ key: v.key, target: v.target, branch: v.branch, updated: v.updated })),
        settings: (await get(runtime))?.settings ?? {},
      }
    }
    const state = await import('./state.ts')
    const [variables, cfg] = await Promise.all([state.envOf(project.id), state.projectSettings(project.id)])
    return {
      variables: variables.flatMap((v) => v.targets.map((target) => ({ key: v.key, target, branch: v.branch ?? '', updated: v.updatedAt }))),
      settings: cfg ? { ...cfg.build, memory_mb: cfg.memory_mb, copies: cfg.copies, max_duration_s: cfg.max_duration_s } : {},
    }
  }
  if (space.role !== 'admin' && space.role !== 'owner') throw new Error('forbidden')
  const member = await spaceMembershipCheck(view.user.id, space.slug, ['owner', 'admin'])
  const owns = check({ pk: 'workspace-projects#' + space.id, sk: 'project#' + project.name }, '#id = :project', {
    values: { ':project': project.id },
  })
  let command: ControlRequest
  if (data.op === 'runtime') {
    const dir = string(data.output_directory)
    if (dir.startsWith('/') || dir.includes('\\') || dir.split('/').includes('..')) invalid()
    const settings = {
      build_command: string(data.build_command, 1024) || null,
      install_command: string(data.install_command, 1024) || null,
      output_directory: dir || null,
      memory_mb: number(data.memory_mb, 128, 8192),
      copies: number(data.copies, 1, 64),
      max_duration_s: number(data.max_duration_s, 1, 900),
    }
    command = { action: 'settings', project: project.id, ...settings }
    if (sample) {
      await transact([member, owns, put({ ...runtime, settings })])
      return {}
    }
  } else {
    if (data.op !== 'set' && data.op !== 'remove') invalid()
    const target = data.target as Target
    const key = string(data.key, 128)
    const branch = string(data.branch ?? '', 120)
    if (!allowed.has(target) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || /^(ORBIT_|__proto__$|constructor$|prototype$)/i.test(key)) invalid()
    if (branch && (target !== 'preview' || !/^[\w.-][\w./-]*$/.test(branch) || branch.includes('..'))) invalid()
    const scope = branch ? { branch } : { targets: [target] }
    if (data.op === 'set') {
      if (typeof data.value !== 'string' || data.value.length > 4096 || data.value.includes('\0')) invalid()
      command = { action: 'env_set', project: project.id, values: { [key]: data.value }, ...scope }
    } else command = { action: 'env_remove', project: project.id, key, ...scope }
    if (sample) {
      const row = { pk, sk: ['env', target, branch, key].join('#') }
      await transact([member, owns, data.op === 'remove' ? remove(row) : put({ ...row, key, target, branch, updated: Date.now() })])
      return {}
    }
  }
  await transact([member, owns])
  const { control } = await import('./control.ts')
  const result = await control(command, 'workspace:' + view.user.id, 'dashboard', 'member')
  if (!result.ok) throw new Error('unavailable')
  ;(await import('./state.ts')).refresh()
  return {}
}
