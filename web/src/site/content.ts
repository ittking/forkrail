import { DOC_PAGES, type DocCategory } from './data/docs'
import { COMPARISONS } from './data/comparisons'
import { FRAMEWORK_GUIDES } from './data/frameworks'
import labels from './zh/ui.json' with { type: 'json' }

import deploy from './zh/deploy.json' with { type: 'json' }
import functions from './zh/functions.json' with { type: 'json' }
import guides from './zh/guides.json' with { type: 'json' }
import routing from './zh/routing.json' with { type: 'json' }
import security from './zh/security.json' with { type: 'json' }
import start from './zh/start.json' with { type: 'json' }

// Use exact source messages so a changed paragraph falls back to its current English
// wording rather than showing an obsolete translation. No position-dependent lookups.
type Dictionary = Record<string, string>
const byCategory: Record<DocCategory, Dictionary> = {
  'Get started': start,
  Deploy: deploy,
  Functions: functions,
  'Routing and caching': routing,
  Monitor: functions,
  'Security and team': security,
  'On your own server': security,
  Reference: routing,
}
const overrides: Record<string, Dictionary> = { drains: security, storage: start }
const chinese = new Map(Object.entries(labels))
for (const dictionary of new Set([guides, ...Object.values(byCategory)])) {
  for (const [source, translation] of Object.entries(dictionary)) {
    if (!chinese.has(source)) chinese.set(source, translation)
  }
}

// Search snippets omit Markdown code delimiters.
for (const guide of FRAMEWORK_GUIDES) {
  const summary = chinese.get(guide.summary)
  if (summary) chinese.set(guide.summary.replaceAll('`', ''), summary.replaceAll('`', ''))
}

export function siteText(source: string) {
  return chinese.get(source) ?? source
}

// These fields are identifiers, code samples, navigation targets or discriminants.
// Category/status are translated at display time, since they also control filtering.
const fixed = new Set(['id', 'slug', 'category', 'code', 'language', 'href', 'to', 'install', 'type', 'tone',
  'state', 'status', 'name', 'competitorState', 'forkrailState'])

function translate<T>(value: T, dictionary: Dictionary): T {
  return localize(value, dictionary) as T
}

function localize(value: unknown, dictionary: Dictionary): unknown {
  if (typeof value === 'string') return Object.hasOwn(dictionary, value) ? dictionary[value] : value
  if (Array.isArray(value)) return value.map(item => localize(item, dictionary))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, field]) => {
    if (key === 'badge' && typeof field === 'string') return [key, siteText(field)]
    return [key, fixed.has(key) ? field : localize(field, dictionary)]
  }))
}

const english = { DOC_PAGES, COMPARISONS, FRAMEWORK_GUIDES }
let translated: typeof english | undefined

export function siteContent(language: string) {
  if (language !== 'zh-CN') return english
  return translated ??= {
    DOC_PAGES: DOC_PAGES.map(page => translate(page, overrides[page.slug] ?? byCategory[page.category])),
    COMPARISONS: COMPARISONS.map(item => ({ ...translate(item, guides), name: siteText(item.name) })),
    FRAMEWORK_GUIDES: translate(FRAMEWORK_GUIDES, guides),
  }
}
