import { BUILD_FIELDS, buildSettingProblem, buildSettingsRequest, NO_BUILD_SETTINGS, hasBuildSettings } from '../lib/build-settings.ts'
import { AUTO, isPreset } from '../lib/presets.ts'
import { control } from './control.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { check, transact } from './web-table.ts'
import type { SpaceView, SpaceProject } from '../lib/spaces.ts'

// Validate everything before provisioning, then apply overrides only to the newly created app.
export function importSettings(data: Record<string, unknown>) {
  const framework = data.framework ?? AUTO
  if (typeof framework !== 'string' || (framework !== AUTO && !isPreset(framework))) throw Error('invalid_request')
  const build = { ...NO_BUILD_SETTINGS }
  for (const { key } of BUILD_FIELDS) {
    const value = data[key] ?? null
    if (value !== null && (typeof value !== 'string' || buildSettingProblem(key, value))) throw Error('invalid_request')
    build[key] = value
  }
  const env = data.environment ?? {}
  if (typeof env !== 'object' || Array.isArray(env)) throw Error('invalid_request')
  const values: Record<string, string> = Object.create(null)
  for (const [k, v] of Object.entries(env)) {
    if (
      !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k) ||
      /^(ORBIT_|AWS_LAMBDA_|PATH$|__proto__$|constructor$|prototype$)/i.test(k) ||
      typeof v !== 'string' ||
      v.includes('\0') ||
      v.length > 4096
    )
      throw Error('invalid_request')
    values[k] = v
  }
  return async (view: SpaceView, project: SpaceProject) => {
    const s = view.current!
    const authorize = async () =>
      transact([
        await spaceMembershipCheck(view.user.id, s.slug, ['owner', 'admin']),
        check({ pk: 'workspace-projects#' + s.id, sk: 'project#' + project.name }, '#id = :id', { values: { ':id': project.id } }),
      ])
    const actor = 'workspace:' + view.user.id
    if (framework !== AUTO || hasBuildSettings(build)) {
      await authorize()
      const result = await control(
        { action: 'settings', project: project.id, ...(framework === AUTO ? {} : { framework }), ...buildSettingsRequest(build) },
        actor,
        'dashboard',
        'member',
      )
      if (!result.ok) throw Error('unavailable')
    }
    if (Object.keys(values).length) {
      await authorize()
      const result = await control(
        { action: 'env_set', project: project.id, targets: ['production'], values },
        actor,
        'dashboard',
        'member',
      )
      if (!result.ok) throw Error('unavailable')
    }
  }
}
