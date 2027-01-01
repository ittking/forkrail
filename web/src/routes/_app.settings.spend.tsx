import { createFileRoute, redirect } from '@tanstack/react-router'

import { SpendSettings, SpendSettingsPending } from '#/components/spend'
import { q } from '#/lib/api'
import { onServer } from '#/lib/place'

export const Route = createFileRoute('/_app/settings/spend')({
  // What only an install on AWS has.
  beforeLoad: () => {
    if (onServer) throw redirect({ to: '/settings' })
  },
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.spend())
  },
  pendingComponent: SpendSettingsPending,
  head: () => ({ meta: [{ title: 'Spend Management – forkrail' }] }),
  component: SpendSettings,
})
