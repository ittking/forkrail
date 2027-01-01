import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { getComparison } from '#/site/data/comparisons'
import { siteHead } from '#/site/head'
import { CompareDetailPage } from '#/site/pages/CompareDetailPage'
import { SiteShell } from '#/site/shell'

export const Route = createFileRoute('/compare/$slug')({
  loader: ({ params }) => {
    if (params.slug === 'aws-diy') throw redirect({ to: '/compare/$slug', params: { slug: 'vps-diy' }, statusCode: 301 })
    if (!getComparison(params.slug)) throw notFound()
  },
  head: ({ params, matches }) => {
    const c = getComparison(params.slug)
    return c ? siteHead(`orbit vs ${c.name}`, c.tagline, { matches, path: `/compare/${c.slug}`, markdownPath: `/compare/${c.slug}.md` }) : {}
  },
  component: CompareRoute,
})

function CompareRoute() {
  const { slug } = Route.useParams()
  return (
    <SiteShell>
      <CompareDetailPage slug={slug} />
    </SiteShell>
  )
}
