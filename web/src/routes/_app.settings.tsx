import { useTranslation } from 'react-i18next'
import { useLoaderData, Outlet, createFileRoute } from '@tanstack/react-router'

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
  if (useLoaderData({ from: '__root__' })?.spaces)
    return (
      <Page className="max-w-[744px]">
        <Outlet />
      </Page>
    )
  return (
    <Page>
      <PageHeader title={tr('settings.teamSettings')} />
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10">
        <SettingsNav
          items={[
            { label: tr('settings.general'), to: '/settings' },
            { label: tr('settings.members'), to: '/settings/members' },
            { label: tr('settings.backups'), to: '/settings/backups' },
            { label: tr('nav.webhooks'), to: '/settings/webhooks' },
            { label: tr('settings.deployments'), to: '/settings/deployments' },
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
