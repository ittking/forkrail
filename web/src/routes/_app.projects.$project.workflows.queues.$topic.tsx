import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { jobsQ } from '#/lib/jobs-api'
import { TopicPage } from '#/components/workflows-view'
import { initialWorkflowTitle, useWorkflowPageTitle } from '#/components/schedules-view'
import { Page } from '#/components/common'
import { PageSkeleton, PanelSkeleton } from '#/components/skeletons'

/** One queue topic: its numbers, its consumers and the messages that gave up. */
export const Route = createFileRoute('/_app/projects/$project/workflows/queues/$topic')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(jobsQ.topic(params.project, params.topic))
  },
  head: ({ matches, params }) => ({ meta: [{ title: `${params.topic} – ${initialWorkflowTitle(matches, 'workflow.queues')} – forkrail` }] }),
  pendingComponent: TopicRoutePending,
  component: TopicRoute,
})

function TopicRoute() {
  const { t } = useTranslation()
  const { project, topic } = Route.useParams()
  useWorkflowPageTitle(`${topic} – ${t('workflow.queues')} – forkrail`)
  return (
    <Page>
      <TopicPage project={project} topic={topic} />
    </Page>
  )
}

function TopicRoutePending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('workflow.queue')}>
      <PanelSkeleton rows={6} />
    </PageSkeleton>
  )
}
