import { createFileRoute } from '@tanstack/react-router'
import { siteHead } from '#/site/head'
import { CompareHubPage } from '#/site/pages/CompareHubPage'
import { SiteShell } from '#/site/shell'

export const Route = createFileRoute('/compare/')({
  head: ({ matches }) => siteHead('Compare Orbit with Vercel, Netlify and a manually managed VPS', 'Compare hosting ownership, deployment workflows, framework support and resource monitoring.', { matches, path: '/compare', markdownPath: '/compare.md' }),
  component: () => (
    <SiteShell>
      <CompareHubPage />
    </SiteShell>
  ),
})
