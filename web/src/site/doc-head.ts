import { docHref, type DocPage } from '#/site/data/docs'
import { siteHead } from '#/site/head'
import { siteOriginFrom } from '#/site/links'

/**
 * A docs page's head: its own title and description, its canonical address, and structured data
 * (a TechArticle and the breadcrumb Docs › page) so search results can show where it sits.
 */
export function docHead(page: DocPage, matches: readonly { loaderData?: unknown }[]) {
  const origin = siteOriginFrom(matches)
  const path = docHref(page.slug)
  const url = `${origin}${path}`
  const title = `${page.seoTitle ?? page.title} | orbit docs`
  const crumbs = [
    { '@type': 'ListItem', position: 1, name: 'Docs', item: `${origin}/docs` },
    ...(page.slug === 'introduction' ? [] : [{ '@type': 'ListItem', position: 2, name: page.title, item: url }]),
  ]
  return siteHead(title, page.description, {
    matches,
    path,
    markdownPath: `/docs/${page.slug}.md`,
    type: 'article',
    jsonLd: [
      {
        '@context': 'https://schema.org',
        '@type': 'TechArticle',
        headline: page.seoTitle ?? page.title,
        description: page.description,
        url,
        inLanguage: 'en',
        articleSection: page.category,
        isPartOf: { '@type': 'WebSite', name: 'orbit', url: origin },
        publisher: { '@type': 'Organization', name: 'orbit', url: origin, logo: `${origin}/favicon.svg` },
      },
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs },
    ],
  })
}
