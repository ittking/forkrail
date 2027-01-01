import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { PageSkeleton, PanelSkeleton, StatsSkeleton } from '#/components/skeletons'
import { ServerUsagePage } from '#/components/this-server'
import { q } from '#/lib/api'

export const Route = createFileRoute('/_app/infrastructure')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.serverNow())
    void context.queryClient.prefetchQuery(q.serverUsage(7))
  },
  pendingComponent: ResourcesPending,
  head: () => ({ meta: [{ title: 'Resources – orbit' }] }),
  component: ServerUsagePage,
})

function ResourcesPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.infrastructure')} description={t('metrics.serverUsageDesc')}>
      <StatsSkeleton />
      <PanelSkeleton rows={4} header />
    </PageSkeleton>
  )
}
