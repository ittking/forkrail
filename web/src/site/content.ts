import { DOC_PAGES } from './data/docs'
import { COMPARISONS } from './data/comparisons'
import { FRAMEWORK_GUIDES } from './data/frameworks'
import labels from './zh/ui.json' with { type: 'json' }

import docs from './zh/vps-docs.json' with { type: 'json' }
import guides from './zh/guides.json' with { type: 'json' }

// Exact source messages keep translations independent of page and section order.
type Dictionary = Record<string, string>
const chinese = new Map(Object.entries(labels))
for (const dictionary of [guides, docs]) {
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
  'state', 'status', 'name', 'competitorState', 'orbitState'])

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
    DOC_PAGES: DOC_PAGES.map(page => translate(page, docs)),
    COMPARISONS: COMPARISONS.map(item => ({ ...translate(item, guides), name: siteText(item.name) })),
    FRAMEWORK_GUIDES: translate(FRAMEWORK_GUIDES, guides),
  }
}
