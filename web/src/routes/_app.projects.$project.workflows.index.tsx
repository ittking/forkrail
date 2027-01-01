import { createFileRoute, useMatches } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { jobsQ } from '#/lib/jobs-api'
import { WorkflowsPage } from '#/components/workflows-view'
import { initialWorkflowTitle, useWorkflowPageTitle } from '#/components/schedules-view'
import { Page } from '#/components/common'
import { projectTitle } from '#/components/project-name'
import { PageSkeleton, PanelSkeleton } from '#/components/skeletons'

/** A project's workflow runs of the last 30 days. */
export const Route = createFileRoute('/_app/projects/$project/workflows/')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(jobsQ.runs(params.project))
  },
  head: ({ matches, params }) => ({ meta: [{ title: `${initialWorkflowTitle(matches, 'nav.workflows')} – ${projectTitle(matches, params.project)} – forkrail` }] }),
  pendingComponent: WorkflowsPending,
  component: Workflows,
})

function Workflows() {
  const { t } = useTranslation()
  const { project } = Route.useParams()
  const projectName = projectTitle(useMatches(), project)
  useWorkflowPageTitle(`${t('nav.workflows')} – ${projectName} – forkrail`)
  return (
    <Page>
      <WorkflowsPage project={project} />
    </Page>
  )
}

function WorkflowsPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.workflows')} description={t('workflow.workflowsDescription')}>
      <PanelSkeleton rows={8} />
    </PageSkeleton>
  )
}
