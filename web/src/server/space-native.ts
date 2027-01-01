import { withProjectHostDeletion } from './space-hosts.ts'
import { gitConnectionKey, liveGitVersion, liveLink } from './space-git-live.ts'
import { patKey } from './space-pat.ts'
import { handleStorage } from './space-storage.ts'
import { isSample } from './place.ts'
import type { SpaceView } from '../lib/spaces.ts'
import { control } from './control.ts'
import { spaceMembershipCheck } from './space-directory.ts'
import { workspaceProjects, deleteProject } from './space-projects.ts'
import { check, get, partition, transact, remove, update, put } from './web-table.ts'

export async function nativeProject(uid: string, id: string, action: 'project_new' | 'project_delete') {
  if (!/^prj-[0-9a-f]{32}$/.test(id)) throw Error('invalid_request')
  const result = await control<{ project: string }>({ action, project: id }, 'workspace:' + uid, 'dashboard', 'member')
  // A previous attempt may have removed native state before workspace cleanup failed.
  if (action === 'project_delete' && !result.ok && result.error === 'no project ' + id) return
  if (!result.ok || result.result.project !== id) throw Error('unavailable')
}

// Keep the name and host reserved until cleanup finishes. Retries use the same opaque ID.
export async function removeApplication(view: SpaceView, id: string) {
  const space = view.current!
  const app = view.projects.find((p) => p.id === id)
  if (!app) throw Error('not_found')
  const uid = view.user.id
  const sid = space.id
  const project = { pk: workspaceProjects(sid), sk: 'project#' + app.name }
  const storage = (isSample ? 'workspace-storage#' : 'workspace-storage-live#') + sid
  const prefix = 'resource#' + id + '#'
  await withProjectHostDeletion(view, id, async () => {
    const guard = await spaceMembershipCheck(uid, space.slug, ['owner', 'admin'])
    if (guard.ConditionCheck?.ExpressionAttributeValues?.[':space']?.S !== sid) throw Error('forbidden')
    const row = await get(project)
    if (!row || row.id !== id) throw Error('not_found')
    const key = gitConnectionKey(sid, id)
    const raw = await get(key)
    const link = liveLink(raw, key)
    if (raw && (!link || link.phase !== 'active' || raw.until > Date.now())) throw Error('conflict')
    const initial = await partition(storage, prefix)
    if (initial.some((r) => r.busy || r.provisioning || r.projectId !== id || r.sk !== prefix + r.id)) throw Error('conflict')
    const changes = [
      guard,
      put({ ...row, ...project, deleting: true }, { condition: '#id = :id', values: { ':id': id } }),
      check({ pk: storage, sk: 'lock#' + id }, 'attribute_not_exists(#pk)'),
      remove({ pk: 'workspace-pat-polls', sk: 'app#' + sid + '#' + id }),
      remove({ pk: 'workspace-git#' + sid, sk: 'project#' + id }),
      remove(
        key,
        link
          ? {
              condition: '#revision = :revision AND #phase = :phase AND (attribute_not_exists(#until) OR #until < :now)',
              values: { ...liveGitVersion(link.revision).values, ':now': Date.now() },
            }
          : { condition: 'attribute_not_exists(#pk)' },
      ),
    ]
    if (link?.tokenId)
      changes.push(
        update(patKey(sid, link.tokenId), 'ADD #bindings :delta', { condition: 'attribute_exists(#pk)', values: { ':delta': -1 } }),
      )
    await transact(changes)
    const verify = check(project, '#id = :id AND #deleting = :yes', { values: { ':id': id, ':yes': true } })
    const resources = await partition(storage, prefix)
    if (resources.some((r) => r.busy || r.provisioning || r.projectId !== id || r.sk !== prefix + r.id)) throw Error('conflict')
    const hooks = 'space-webhooks#' + sid + '#' + id
    for (const hook of await partition(hooks, 'hook#')) {
      if (hook.space !== sid || hook.project !== id || hook.sk !== 'hook#' + hook.id) throw Error('conflict')
      const binding = {
        condition: '#space = :space AND #project = :project AND #id = :id',
        values: { ':space': sid, ':project': id, ':id': hook.id },
      }
      await transact([
        guard,
        verify,
        remove({ pk: hooks, sk: hook.sk }, binding),
        remove({ pk: 'notify', sk: 'webhook#' + hook.id }, binding),
      ])
    }
    await transact([guard, verify, remove({ pk: hooks, sk: 'count' })])
    if (!isSample) await nativeProject(uid, id, 'project_delete')
    // Storage verifies the native ID, generated name and exclusive ownership again before deletion.
    for (const r of resources) {
      await handleStorage(view, { op: 'delete', id, resource: r.id, revision: r.revision }, true)
    }
    if ((await partition(storage, prefix)).length) throw Error('conflict')
    for (const [pk, start] of [
      ['space-deploy-hooks#' + sid + '#' + id, ''],
      ['space-deploy-hook-rate#' + sid + '#' + id, ''],
      ['workspace-git-deliveries#' + sid, id + '#'],
      ['space-config#' + sid + '#' + id, ''],
      ['space-automation-preview#' + sid + '#' + id, ''],
      ['space-deploy-sample#' + id, ''],
      ['protection#' + id, ''],
    ] as const) {
      const rows = await partition(pk, start)
      for (let i = 0; i < rows.length; i += 98)
        await transact([guard, verify, ...rows.slice(i, i + 98).map((r) => remove({ pk, sk: r.sk }))])
    }
    await deleteProject(uid, space, id, true)
  })
}
