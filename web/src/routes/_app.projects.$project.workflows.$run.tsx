import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { jobsQ } from '#/lib/jobs-api'
import { RunPage } from '#/components/workflows-view'
import { initialWorkflowTitle, useWorkflowPageTitle } from '#/components/schedules-view'
import { Page } from '#/components/common'
import { PageSkeleton, PanelSkeleton } from '#/components/skeletons'

/** One workflow run: its steps top to bottom, and cancelling or running it again. */
export const Route = createFileRoute('/_app/projects/$project/workflows/$run')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(jobsQ.run(params.project, params.run))
  },
  head: ({ matches }) => ({ meta: [{ title: `${initialWorkflowTitle(matches, 'workflow.runTitle')} – forkrail` }] }),
  pendingComponent: RunPending,
  component: Run,
})

function Run() {
  const { t } = useTranslation()
  const { project, run } = Route.useParams()
  useWorkflowPageTitle(`${t('workflow.runTitle')} – forkrail`)
  return (
    <Page>
      <RunPage project={project} run={run} />
    </Page>
  )
}

function RunPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('workflow.runTitle')}>
      <PanelSkeleton rows={8} />
    </PageSkeleton>
  )
}
