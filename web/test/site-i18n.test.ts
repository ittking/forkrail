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

const { DOC_REDIRECTS, getDocPage } = await import('../src/site/data/docs.ts')
const { default: vpsDocs } = await import('../src/site/zh/vps-docs.json', { with: { type: 'json' } })

test('all visible VPS documentation strings are covered by the Chinese dictionary', () => {
  const fixed = new Set(['slug', 'id', 'category', 'code', 'language', 'href', 'install', 'type', 'tone'])
  const seen = new Set<string>()
  function check(value: unknown, key = '') {
    if (fixed.has(key)) return
    if (typeof value === 'string') {
      if (value.trim()) {
        assert.ok(Object.hasOwn(vpsDocs, value), value)
        seen.add(value)
      }
    } else if (Array.isArray(value)) {
      for (const item of value) check(item, key)
    } else if (value && typeof value === 'object') {
      for (const [field, item] of Object.entries(value)) check(item, field)
    }
  }
  check(en.DOC_PAGES)
  assert.deepEqual(seen, new Set(Object.keys(vpsDocs)))
})

test('VPS docs link to current routes and existing section anchors', () => {
  const bySlug = new Map(en.DOC_PAGES.map(page => [page.slug, page]))
  for (const page of en.DOC_PAGES) {
    JSON.stringify(page.sections, (key, value) => {
      if (key === 'code' || typeof value !== 'string') return value
      const links = key === 'href'
        ? [value]
        : Array.from(value.matchAll(/\]\(([^)]+)\)/g), match => match[1])
      for (const href of links) {
        const target = href.match(/^(?:\/docs(?:\/([\w-]+))?)?(?:#([\w-]+))?$/)
        if (!target || !href) continue
        const slug = href.startsWith('#') ? page.slug : target[1] ?? 'introduction'
        const linked = bySlug.get(slug)
        assert.ok(linked, `${page.slug} → ${href}`)
        if (target[2]) {
          assert.ok(linked.sections.some(s =>
            s.id === target[2] || s.blocks.some(b => b.type === 'h3' && b.id === target[2])
          ), `${page.slug} → ${href}`)
        }
      }
      return value
    })
  }
})

test('retired product docs are redirect aliases and have supported destinations', () => {
  assert.deepEqual(DOC_REDIRECTS, {
    'firewall-and-protection': 'firewall',
    'function-regions': 'functions',
    'concurrent-compute': 'server-busy',
    'spend-budgets': 'logs-and-observability',
    pricing: 'server',
  })
  for (const [old, current] of Object.entries(DOC_REDIRECTS)) {
    assert.equal(getDocPage(old), undefined)
    assert.equal(getDocPage(current)?.slug, current)
  }
})
