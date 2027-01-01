import { createFileRoute } from '@tanstack/react-router'
import { siteHead } from '#/site/head'
import { CompareHubPage } from '#/site/pages/CompareHubPage'
import { SiteShell } from '#/site/shell'

export const Route = createFileRoute('/compare/')({
  head: ({ matches }) => siteHead('Compare orbit with Vercel, Netlify and AWS on your own', 'Where your code runs, who bills you, and what is built in, in plain terms.', { matches, path: '/compare', markdownPath: '/compare.md' }),
  component: () => (
    <SiteShell>
      <CompareHubPage />
    </SiteShell>
  ),
})
