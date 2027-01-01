import { useTranslation } from 'react-i18next'
import { createFileRoute } from '@tanstack/react-router'

import projectMessages from '#/i18n/modules/project.json'
import { Page } from '#/components/common'
import { EnvView } from '#/components/env-view'
import { q } from '#/lib/api'
import { PageSkeleton, PanelSkeleton, ToolbarSkeleton } from '#/components/skeletons'

export const Route = createFileRoute('/_app/environment-variables')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.env())
  },
  pendingComponent: EnvPending,
  head: ({ matches }) => ({
    meta: [{ title: projectMessages.envPageTitle[(matches[0]?.loaderData as { locale?: string } | undefined)?.locale === 'zh-CN' ? 1 : 0] }],
  }),
  component: () => (
    <Page>
      <EnvView />
    </Page>
  ),
})

function EnvPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.env')} description={t('project.envTeamPending')}>
      <PanelSkeleton rows={2} className="mb-6" />
      <ToolbarSkeleton />
      <PanelSkeleton rows={10} />
    </PageSkeleton>
  )
}
