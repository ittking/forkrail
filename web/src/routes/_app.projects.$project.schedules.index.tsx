import { createFileRoute, useMatches } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Page, Panel } from '#/components/common'
import { projectTitle } from '#/components/project-name'
import { initialWorkflowTitle, SchedulesView, useWorkflowPageTitle } from '#/components/schedules-view'
import { q } from '#/lib/api'
import { PageSkeleton, PanelSkeleton, StatsSkeleton } from '#/components/skeletons'

export const Route = createFileRoute('/_app/projects/$project/schedules/')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(q.schedules(params.project))
    void context.queryClient.prefetchQuery(q.scheduleLast(params.project))
    void context.queryClient.prefetchQuery(q.env(params.project))
  },
  head: ({ matches, params }) => ({ meta: [{ title: `${initialWorkflowTitle(matches, 'nav.schedules')} – ${projectTitle(matches, params.project)} – forkrail` }] }),
  pendingComponent: SchedulesPending,
  component: ProjectSchedules,
})

function ProjectSchedules() {
  const { t } = useTranslation()
  const { project } = Route.useParams()
  const projectName = projectTitle(useMatches(), project)
  useWorkflowPageTitle(`${t('nav.schedules')} – ${projectName} – forkrail`)
  return (
    <Page>
      <SchedulesView project={project} />
    </Page>
  )
}

function SchedulesPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('nav.schedules')} description={t('workflow.schedulesDescription')}>
      <Panel className="mb-4 p-5">
        <StatsSkeleton />
      </Panel>
      <PanelSkeleton rows={3} />
    </PageSkeleton>
  )
}
