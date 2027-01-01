import { createFileRoute, notFound } from '@tanstack/react-router'
import { getFrameworkGuide } from '#/site/data/frameworks'
import { siteHead } from '#/site/head'
import { siteOriginFrom } from '#/site/links'
import { FrameworkGuidePage } from '#/site/pages/FrameworkGuidePage'
import { SiteShell } from '#/site/shell'

export const Route = createFileRoute('/frameworks/$slug')({
  loader: ({ params }) => {
    if (!getFrameworkGuide(params.slug)) throw notFound()
  },
  head: ({ params, matches }) => {
    const f = getFrameworkGuide(params.slug)
    if (!f) return {}
    const path = `/frameworks/${f.slug}`
    const url = `${siteOriginFrom(matches)}${path}`
    const desc = f.summary.replace(/`/g, '')
    return siteHead(`${f.headline} | orbit`, desc, {
      matches,
      path,
      type: 'article',
      markdownPath: `${path}.md`,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'TechArticle',
          headline: f.headline,
          description: desc,
          url,
          inLanguage: 'en',
          articleSection: f.category,
          isPartOf: { '@type': 'WebSite', name: 'orbit', url: siteOriginFrom(matches) },
          publisher: { '@type': 'Organization', name: 'orbit', url: siteOriginFrom(matches), logo: `${siteOriginFrom(matches)}/favicon.svg` },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Frameworks', item: `${siteOriginFrom(matches)}/frameworks` },
            { '@type': 'ListItem', position: 2, name: f.name, item: url },
          ],
        },
      ],
    })
  },
  component: FrameworkRoute,
})

function FrameworkRoute() {
  const { slug } = Route.useParams()
  return (
    <SiteShell>
      <FrameworkGuidePage slug={slug} />
    </SiteShell>
  )
}
