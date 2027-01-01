import { Outlet, createFileRoute } from '@tanstack/react-router'

import { Page, PageHeader } from '#/components/common'
import { SettingsNav } from '#/components/settings'
import { q } from '#/lib/api'
import { onServer } from '#/lib/place'

export const Route = createFileRoute('/_app/settings')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.teamSettings())
  },
  head: () => ({ meta: [{ title: 'Settings – forkrail' }] }),
  component: TeamSettings,
})

function TeamSettings() {
  return (
    <Page>
      <PageHeader title="Team settings" />
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10">
        <SettingsNav
          items={[
            { label: 'General', to: '/settings' },
            { label: 'Members', to: '/settings/members' },
            // A server is where its apps run and costs the same whatever they do.
            ...(onServer
              ? []
              : [
                  { label: 'Hosting', to: '/settings/hosting' } as const,
                  { label: 'Spend Management', to: '/settings/spend' } as const,
                ]),
            // On AWS `forkrail git setup` connects it.
            ...(onServer ? [{ label: 'Git', to: '/settings/git' } as const] : []),
            ...(onServer ? [{ label: 'Backups', to: '/settings/backups' } as const] : []),
            { label: 'Email', to: '/settings/email' },
            { label: 'Webhooks', to: '/settings/webhooks' },
            { label: 'Deployments', to: '/settings/deployments' },
            { label: 'Integrations', to: '/settings/integrations' },
            { label: 'Agents & CLI', to: '/settings/agents' },
            { label: 'Updates', to: '/settings/updates' },
          ]}
        />
        <div className="min-w-0">
          <Outlet />
        </div>
      </div>
    </Page>
  )
}
