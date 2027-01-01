import { useTranslation } from 'react-i18next'
import { Outlet, createFileRoute } from '@tanstack/react-router'

import { Page, PageHeader } from '#/components/common'
import { SettingsNav } from '#/components/settings'
import { q } from '#/lib/api'

export const Route = createFileRoute('/_app/settings')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.teamSettings())
  },
  head: () => ({ meta: [{ title: 'Settings – orbit' }] }),
  component: TeamSettings,
})

function TeamSettings() {
  const { t: tr } = useTranslation()
  return (
    <Page>
      <PageHeader title={tr('settings.teamSettings')} />
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10">
        <SettingsNav
          items={[
            { label: tr('settings.general'), to: '/settings' },
            { label: tr('settings.members'), to: '/settings/members' },
            { label: 'Git', to: '/settings/git' },
            { label: tr('settings.backups'), to: '/settings/backups' },
            { label: tr('settings.email'), to: '/settings/email' },
            { label: tr('nav.webhooks'), to: '/settings/webhooks' },
            { label: tr('settings.deployments'), to: '/settings/deployments' },
            { label: tr('settings.integrations'), to: '/settings/integrations' },
            { label: tr('settings.agentsCli'), to: '/settings/agents' },
            { label: tr('settings.updates'), to: '/settings/updates' },
          ]}
        />
        <div className="min-w-0">
          <Outlet />
        </div>
      </div>
    </Page>
  )
}
