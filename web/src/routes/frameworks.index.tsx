import { createFileRoute } from '@tanstack/react-router'
import { siteHead } from '#/site/head'
import { siteOriginFrom } from '#/site/links'
import { FrameworksHubPage } from '#/site/pages/FrameworksHubPage'
import { SiteShell } from '#/site/shell'

export const Route = createFileRoute('/frameworks/')({
  head: ({ matches }) =>
    siteHead(
      'Frameworks – orbit',
      'Deploy SvelteKit, Astro, Nuxt, TanStack Start, React Router, Remix, Vite, Next.js, FastAPI, Django, Flask, Express, Hono, Go, and Rust on your own AWS account.',
      {
        matches,
        path: '/frameworks',
        markdownPath: '/frameworks.md',
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: 'orbit Frameworks & Runtimes',
            url: `${siteOriginFrom(matches)}/frameworks`,
            isPartOf: { '@type': 'WebSite', name: 'orbit', url: siteOriginFrom(matches) },
          },
        ],
      },
    ),
  component: () => (
    <SiteShell>
      <FrameworksHubPage />
    </SiteShell>
  ),
})
