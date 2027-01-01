import { useEffect } from 'react'
import { useMatches, Outlet, createFileRoute } from '@tanstack/react-router'
import messages from '#/i18n/modules/fire.json'
import { useTranslation } from 'react-i18next'
import { useQuery } from '#/lib/react-query'

import { Page, PageHeader } from '#/components/common'
import { AttackModeButton, FIREWALL_DESCRIPTION, FirewallTabs } from '#/components/firewall-section'
import { projectTitle } from '#/components/project-name'
import { q } from '#/lib/api'
import { type FwRange, isFwRange } from '#/lib/firewall'

/** The window the section's traffic pages show, kept as the tabs change. */
type Search = { range?: FwRange }

/** A project's Firewall section: what it did (Overview, Traffic, Blocked), the routers' own limits (DDoS), and its rules (Settings). */
export const Route = createFileRoute('/_app/projects/$project/firewall')({
  validateSearch: (search: Record<string, unknown>): Search => (isFwRange(search.range) ? { range: search.range } : {}),
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(q.firewall(params.project))
    void context.queryClient.prefetchQuery(q.firewallMitigations(params.project))
  },
  head: ({ params, matches }) => {
    const locale = (matches[0]?.loaderData as { locale?: string } | undefined)?.locale
    const title = messages.firewallPageTitle[locale === 'zh-CN' ? 1 : 0].replace('{{project}}', () => projectTitle(matches, params.project))
    return { meta: [{ title }] }
  },
  component: ProjectFirewall,
})

function ProjectFirewall() {
  const { t } = useTranslation()
  const { project } = Route.useParams()
  const matches = useMatches()
  const title = t('fire.firewallPageTitle', { project: projectTitle(matches, project) })
  useEffect(() => { document.title = title }, [title])
  const { range } = Route.useSearch()
  const view = useQuery(q.firewall(project))
  return (
    <Page>
      <PageHeader title={t('nav.firewall')} description={t(FIREWALL_DESCRIPTION)} actions={<AttackModeButton project={project} />} />
      <FirewallTabs project={project} range={range} pending={view.data?.pending.length} />
      <Outlet />
    </Page>
  )
}
