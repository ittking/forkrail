import type { SpaceView } from '../lib/spaces.ts'

// These tools are read-only, including when a deployment token is supplied.
const registry = [
  ['list_projects', 'List projects in this workspace', 'projects', '', false],
  ['list_deployments', 'List deployments for a project', 'releases', 'list', true],
  ['get_deployment', 'Read a deployment status', 'releases', 'detail', true],
  ['get_metrics', 'Project usage over the last day', 'insights', 'overview', true],
  ['get_logs', 'Recent log event metadata', 'insights', 'logs', true],
  ['list_domains', 'Default and custom domains', 'hosts', 'list', true],
  ['list_schedules', 'Scheduled jobs', 'automation', 'schedules', true],
  ['list_workflows', 'Workflow runs', 'automation', 'workflows', true],
] as const
const versions = ['2025-11-25', '2025-06-18', '2025-03-26']
const answer = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
export async function spaceMcp(message: Record<string, unknown>, view: SpaceView, invoke: (args: Record<string, unknown>) => Promise<Response>) {
  const { method, id, params } = message
  const fail = (code: number, message: string) =>
    answer({ jsonrpc: '2.0', id: typeof id === 'number' || typeof id === 'string' ? id : null, error: { code, message } })
  const ok = (result: unknown) => answer({ jsonrpc: '2.0', id, result })
  if (message.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request')
  if (id === undefined && method.startsWith('notifications/')) return new Response(null, { status: 202 })
  if (typeof id !== 'number' && typeof id !== 'string') return fail(-32600, 'Invalid request')
  const p = (params ?? {}) as Record<string, unknown>
  if (method === 'initialize')
    return ok({
      protocolVersion: versions.find((v) => v === p.protocolVersion) ?? versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'orbit-workspace', version: '1.0.0' },
    })
  if (method === 'ping') return ok({})
  if (method === 'tools/list')
    return ok({
      tools: registry.map(([name, description, , , project]) => ({
        name,
        description,
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ...(project ? { id: { type: 'string', description: 'Workspace project ID' } } : {}),
            ...(name === 'get_deployment' ? { deployment: { type: 'string' } } : {}),
          },
          required: !project ? [] : name === 'get_deployment' ? ['id', 'deployment'] : ['id'],
        },
      })),
    })
  if (method !== 'tools/call') return fail(-32601, 'Method not found')
  const tool = registry.find(([name]) => name === p.name)
  if (!tool) return fail(-32602, 'Unknown tool')
  const args = (p.arguments ?? {}) as Record<string, unknown>
  const [name, , action, op, project] = tool
  const detail = name === 'get_deployment'
  if (
    typeof args !== 'object' ||
    Array.isArray(args) ||
    Object.keys(args).some((k) => !(project && k === 'id') && !(detail && k === 'deployment')) ||
    (project && !view.projects.some((p) => p.id === args.id)) ||
    (detail && typeof args.deployment !== 'string')
  )
    return fail(-32602, 'Invalid arguments')
  const result = await invoke({ action, op, ...args })
  const value = await result.json()
  // TXT verification challenges and deployment URLs need not enter a chat transcript.
  const text = JSON.stringify(value, (key, v) => (['pending', 'url', 'token', 'secret', 'record'].includes(key) ? undefined : v))
  return ok({ content: [{ type: 'text', text }], isError: !result.ok })
}
