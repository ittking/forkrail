import type { Locale } from '#/i18n/detect'
import routingMessages from '#/i18n/modules/routing.json'
import { useTranslation } from 'react-i18next'
import { createFileRoute } from '@tanstack/react-router'

import { Page } from '#/components/common'
import { DomainsView } from '#/components/domains-view'
import { q } from '#/lib/api'
import { PageSkeleton, PanelSkeleton, ToolbarSkeleton } from '#/components/skeletons'

export const Route = createFileRoute('/_app/domains')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.domains())
  },
  pendingComponent: DomainsPending,
  head: ({ matches }) => ({ meta: [{ title: routingMessages.domainsPageTitle[(matches[0]?.loaderData as { locale?: Locale } | undefined)?.locale === 'zh-CN' ? 1 : 0] }] }),
  component: () => (
    <Page>
      <DomainsView />
    </Page>
  ),
})

function DomainsPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.domains')} description={t('routing.teamDomainsIntro')}>
      <ToolbarSkeleton />
      <PanelSkeleton rows={10} />
    </PageSkeleton>
  )
}
