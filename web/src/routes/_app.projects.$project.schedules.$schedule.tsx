import { createFileRoute, useMatches } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { initialWorkflowTitle, useWorkflowPageTitle } from '#/components/schedules-view'
import { Page } from '#/components/common'
import { projectTitle } from '#/components/project-name'
import { ScheduleDetail, ScheduleDetailSkeleton } from '#/components/schedule-detail'
import { q } from '#/lib/api'

export const Route = createFileRoute('/_app/projects/$project/schedules/$schedule')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(q.schedules(params.project))
    void context.queryClient.prefetchQuery(q.scheduleDetail(params.project, params.schedule))
    void context.queryClient.prefetchQuery(q.scheduleLast(params.project))
  },
  head: ({ matches, params }) => ({ meta: [{ title: `${params.schedule} – ${initialWorkflowTitle(matches, 'nav.schedules')} – ${projectTitle(matches, params.project)} – forkrail` }] }),
  pendingComponent: SchedulePending,
  component: ProjectSchedule,
})

function ProjectSchedule() {
  const { t } = useTranslation()
  const { project, schedule } = Route.useParams()
  const projectName = projectTitle(useMatches(), project)
  useWorkflowPageTitle(`${schedule} – ${t('nav.schedules')} – ${projectName} – forkrail`)
  return (
    <Page>
      <ScheduleDetail key={schedule} project={project} schedule={schedule} />
    </Page>
  )
}

function SchedulePending() {
  return (
    <Page>
      <ScheduleDetailSkeleton />
    </Page>
  )
}
