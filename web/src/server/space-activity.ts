import { randomUUID } from 'node:crypto'
import type { SpaceView } from '../lib/spaces.ts'
import { newest, put, ttl, write } from './web-table.ts'

const key = (view: SpaceView) => 'space-events#' + view.current!.id
const reads = new Set(['overview', 'logs', 'list', 'detail', 'download', 'read', 'schedules', 'workflows', 'queues', 'deploy_hooks', 'webhooks'])

// Only record the category, authenticated actor and a server-resolved project.
// Never serialize a request, control response, variable value or webhook URL.
export async function changed<T>(view: SpaceView, action: string, data: Record<string, unknown>, result: T) {
  if (
    typeof data.op === 'string' &&
    reads.has(data.op) &&
    ['git', 'storage', 'releases', 'config', 'hosts', 'automation', 'network'].includes(action)
  )
    return result
  const at = Date.now()
  const scope =
    action === 'project'
      ? (result as { name: string; id: string })
      : ['upload', 'deleteProject', 'storage', 'releases', 'config', 'hosts', 'automation', 'network', 'git'].includes(action)
        ? view.projects.find((p) => p.id === data.id)
        : undefined
  try {
    await write(
      put({
        pk: key(view),
        sk: at + '#' + randomUUID(),
        at,
        action,
        actor: view.user.name,
        project: scope?.name ?? null,
        projectId: scope?.id ?? null,
        ttl: ttl(at + 30 * 86400000),
      }),
    )
  } catch {
    // A failed activity write must not lead a user to retry an already applied change.
    console.warn('Workspace activity could not be saved')
  }
  return result
}
export async function activity(view: SpaceView) {
  return (await newest(key(view), 100))
    .filter((row) => row.at > Date.now() - 30 * 86400000)
    .map(({ at, action, actor, project }) => ({ at, action, actor, project }))
}
