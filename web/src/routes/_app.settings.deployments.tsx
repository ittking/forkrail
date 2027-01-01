import { createFileRoute } from '@tanstack/react-router'

import { BuildsCard } from '#/components/builds-card'
import { InstallRetentionCard } from '#/components/retention'
import { SettingsSkeleton } from '#/components/skeletons'
import { q } from '#/lib/api'
import { onServer } from '#/lib/place'

export const Route = createFileRoute('/_app/settings/deployments')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.installRetention())
    if (onServer) void context.queryClient.prefetchQuery(q.builds())
  },
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Deployments – forkrail' }] }),
  component: DeploymentsPage,
})

function DeploymentsPage() {
  return (
    <div className="flex flex-col gap-6">
      {onServer && <BuildsCard />}
      <InstallRetentionCard />
    </div>
  )
}
