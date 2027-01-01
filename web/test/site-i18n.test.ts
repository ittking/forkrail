import { test } from 'node:test'
import assert from 'node:assert/strict'
import './as-built.ts'

const { siteContent } = await import('../src/site/content.ts')
const { markdownForPath } = await import('../src/server/site-discovery.ts')
const en = siteContent('en')
const zh = siteContent('zh-CN')

test('each guide, comparison and document has a Chinese introduction and stable URL', () => {
  for (const key of ['DOC_PAGES', 'COMPARISONS', 'FRAMEWORK_GUIDES'] as const) {
    assert.deepEqual(zh[key].map(p => p.slug), en[key].map(p => p.slug))
    for (const page of zh[key]) {
      assert.match('tagline' in page ? page.tagline : page.summary, /\p{Script=Han}/u, page.slug)
    }
  }
})

test('translations preserve section anchors, code samples and link destinations', () => {
  const tokens = (content: unknown) => {
    const result: string[] = []
    JSON.stringify(content, (key, value) => {
      if (typeof value === 'string') {
        if (['code', 'href', 'slug', 'id', 'category', 'type', 'install', 'language'].includes(key)) result.push(value)
        else result.push(...(value.match(/`[^`]+`|\]\([^)]+\)/g) ?? []).sort())
      }
      return value
    })
    return result
  }
  for (const key of ['DOC_PAGES', 'COMPARISONS', 'FRAMEWORK_GUIDES'] as const) {
    zh[key].forEach((page, i) => assert.deepEqual(tokens(page), tokens(en[key][i]), page.slug))
  }
})

test('Markdown has a Chinese mirror and defaults to English for existing clients', () => {
  const origin = 'https://example.com'
  const routes = ['/', '/docs', '/frameworks', '/compare',
    ...en.DOC_PAGES.map(p => '/docs/' + p.slug),
    ...en.COMPARISONS.map(p => '/compare/' + p.slug),
    ...en.FRAMEWORK_GUIDES.map(p => '/frameworks/' + p.slug)]
  for (const path of routes) {
    assert.equal(markdownForPath(path, origin), markdownForPath(path, origin, 'en'))
    assert.match(markdownForPath(path, origin, 'zh-CN') ?? '', /\p{Script=Han}/u, path)
  }
})
