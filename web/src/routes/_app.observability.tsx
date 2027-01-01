import { useTranslation } from 'react-i18next'
import { Suspense } from 'react'
import { Outlet, createFileRoute } from '@tanstack/react-router'

import { ObsSkeleton, ObsTabs, ObsToolbar, rangeSearch } from '#/components/observability-tabs'
import { Page, PageHeader } from '#/components/common'

/** Every project's Observability: its tabs (lib/observability.ts), each over the window in the address. */
export const Route = createFileRoute('/_app/observability')({
  validateSearch: rangeSearch,
  component: TeamObservability,
})

function TeamObservability() {
  const { t } = useTranslation()
  return (
    <Page>
      <PageHeader title={t('nav.observability')} description={t('observe.teamOverviewServer')} />
      <ObsTabs />
      <ObsToolbar />
      <Suspense fallback={<ObsSkeleton />}>
        <Outlet />
      </Suspense>
    </Page>
  )
}
