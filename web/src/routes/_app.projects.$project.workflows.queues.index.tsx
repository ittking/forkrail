import { createFileRoute, useMatches } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { jobsQ } from '#/lib/jobs-api'
import { QueuesPage } from '#/components/workflows-view'
import { initialWorkflowTitle, useWorkflowPageTitle } from '#/components/schedules-view'
import { Page } from '#/components/common'
import { projectTitle } from '#/components/project-name'
import { PageSkeleton, PanelSkeleton } from '#/components/skeletons'

/** A project's queue topics and their consumers. */
export const Route = createFileRoute('/_app/projects/$project/workflows/queues/')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(jobsQ.topics(params.project))
  },
  head: ({ matches, params }) => ({ meta: [{ title: `${initialWorkflowTitle(matches, 'workflow.queues')} – ${projectTitle(matches, params.project)} – forkrail` }] }),
  pendingComponent: QueuesPending,
  component: Queues,
})

function Queues() {
  const { t } = useTranslation()
  const { project } = Route.useParams()
  const projectName = projectTitle(useMatches(), project)
  useWorkflowPageTitle(`${t('workflow.queues')} – ${projectName} – forkrail`)
  return (
    <Page>
      <QueuesPage project={project} />
    </Page>
  )
}

function QueuesPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.workflows')} description={t('workflow.workflowsDescription')}>
      <PanelSkeleton rows={4} />
    </PageSkeleton>
  )
}
