import { Asset, useRouter, useTags } from '@tanstack/react-router'
import { siteText } from './content'

// The same URL serves either locale. Translate only descriptive metadata, never the
// canonical URLs, JSON-LD property names or technical fields used by crawlers.
function label(text: string): string {
  const exact = siteText(text)
  if (exact !== text) return exact
  for (const [suffix, localized] of [[' | forkrail docs', ' | forkrail 文档'], [' | forkrail', ' | forkrail'], [' (Markdown)', ' (Markdown)']]) {
    if (text.endsWith(suffix)) return label(text.slice(0, -suffix.length)) + localized
  }
  if (text.startsWith('forkrail vs ')) return siteText('forkrail vs {name}').replace('{name}', siteText(text.slice(12)))
  return text
}

function article(key: string, value: unknown) {
  if (typeof value !== 'string') return value
  if (key === 'inLanguage') return 'zh-CN'
  return ['name', 'headline', 'description', 'articleSection'].includes(key) ? label(value) : value
}

export function ChineseSiteHead() {
  const tags = useTags()
  const router = useRouter()
  return (
    <>
      {tags.map((tag) => {
        const rendered = { ...tag }
        if (rendered.tag === 'title' && typeof rendered.children === 'string') rendered.children = label(rendered.children)
        if (rendered.tag === 'meta' && typeof rendered.attrs?.content === 'string') {
          const field = rendered.attrs.name ?? rendered.attrs.property
          if (['description', 'og:title', 'og:description', 'twitter:title', 'twitter:description'].includes(String(field))) {
            rendered.attrs = { ...rendered.attrs, content: label(rendered.attrs.content) }
          }
        }
        if (rendered.tag === 'link' && typeof rendered.attrs?.title === 'string') {
          rendered.attrs = { ...rendered.attrs, title: label(rendered.attrs.title) }
        }
        if (rendered.tag === 'script' && rendered.attrs?.type === 'application/ld+json' && typeof rendered.children === 'string') {
          rendered.children = JSON.stringify(JSON.parse(rendered.children, article)).replace(/</g, '\\u003c')
        }
        return <Asset {...rendered} key={JSON.stringify(tag)} nonce={router.options.ssr?.nonce} />
      })}
      <meta property="og:locale" content="zh_CN" />
    </>
  )
}
