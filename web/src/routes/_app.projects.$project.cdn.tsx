import { useTranslation } from 'react-i18next'
import { Outlet, createFileRoute } from '@tanstack/react-router'

import { Page } from '#/components/common'
import { CdnTabs } from '#/components/cdn-section'
import { rangeSearch } from '#/lib/observability'
import { onServer } from '#/lib/place'

/** A project's CDN section: Overview, Cache, Redirects and Routing rules (components/cdn-section.tsx). */
export const Route = createFileRoute('/_app/projects/$project/cdn')({
  validateSearch: rangeSearch,
  component: ProjectCdn,
})

/** One step denser than other pages (styles.css `.dense`): a short title, the tabs and the window on one row. */
function ProjectCdn() {
  const { t } = useTranslation()
  const { project } = Route.useParams()
  return (
    <Page className="dense md:pt-6">
      <h1 className="display mb-2 text-3xl text-foreground">{t(onServer ? 'nav.cacheRouting' : 'nav.cdn')}</h1>
      <CdnTabs project={project} />
      <Outlet />
    </Page>
  )
}
