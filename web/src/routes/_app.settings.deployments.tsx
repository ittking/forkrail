import { createFileRoute } from '@tanstack/react-router'

import { BuildsCard } from '#/components/builds-card'
import { InstallRetentionCard } from '#/components/retention'
import { SettingsSkeleton } from '#/components/skeletons'
import { q } from '#/lib/api'

export const Route = createFileRoute('/_app/settings/deployments')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.installRetention())
    void context.queryClient.prefetchQuery(q.builds())
  },
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Deployments – orbit' }] }),
  component: DeploymentsPage,
})

function DeploymentsPage() {
  return (
    <div className="flex flex-col gap-6">
      <BuildsCard />
      <InstallRetentionCard />
    </div>
  )
}
