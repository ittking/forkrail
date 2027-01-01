import { createFileRoute, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { AgentsSettings } from '#/components/agents-page'
import { q } from '#/lib/api'
import { mcpGrants } from '#/lib/mcp-apps'

const accessPath = createServerFn({ method: 'GET' }).handler(async () => {
  if (process.env.ORBIT_SPACES !== '1' && !process.env.ORBIT_ADMIN_EMAIL) return null
  const active = await (await import('../server/space-api.ts')).session(getRequest())
  if (!active) throw Error('forbidden')
  const { user, spaces } = await (await import('../server/space-directory.ts')).directory(active.userId)
  if (!user.admin) throw Error('forbidden')
  const current = spaces.find((s) => s.slug === active.last) ?? spaces[0]
  return current ? '/w/' + current.id + '/access' : '/workspaces'
})

export const Route = createFileRoute('/_app/settings/agents')({
  head: () => ({ meta: [{ title: 'Agents & CLI – orbit' }] }),
  loader: async ({ context }) => {
    const to = await accessPath()
    if (to) throw redirect({ to, replace: true })
    void context.queryClient.prefetchQuery(q.account())
    void context.queryClient.prefetchQuery(mcpGrants())
  },
  component: AgentsSettings,
})
