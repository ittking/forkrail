import messages from './messages.json' with { type: 'json' }
import templates from './error-templates.json' with { type: 'json' }

// Only match known UI errors. Never translate an arbitrary substring of a diagnostic.
function appLabel(source: string) {
  return source.replace(/orbit project\b|\b([Aa]) project\b|\bprojects?\b/g, (word, article) =>
    article ? article + 'n app' : word.startsWith('orbit ') ? word : word === 'projects' ? 'apps' : 'app',
  )
}

const fixed = new Map<string, { en: string; zh: string }>()
for (const [source, zh] of Object.entries(messages)) {
  const en = appLabel(source)
  fixed.set(source, { en, zh })
  fixed.set(en, { en, zh })
}
const patterns = Object.entries(templates)
  .flatMap(([source, zh]) => {
    const en = appLabel(source)
    return [...new Set([source, en])].map((key) => ({ parts: key.split(/\{\d+\}/), en, zh }))
  })
  .sort((a, b) => b.parts.join('').length - a.parts.join('').length)

export function localizeError(message: string, language: string): string {
  const chinese = language === 'zh-CN'
  if (!message || typeof message !== 'string') return message
  const known = fixed.get(message)
  if (known) return chinese ? known.zh : known.en
  if (message.length > 2048 || message.includes('\n')) return message
  // Literal delimiters only, even when a value contains a regexp or another placeholder.
  next: for (const { parts, en, zh } of patterns) {
    if (!message.startsWith(parts[0]) || !message.endsWith(parts[parts.length - 1])) continue
    let start = parts[0].length
    const args: string[] = []
    for (let i = 1; i < parts.length; i++) {
      const end = i === parts.length - 1 ? message.length - parts[i].length : message.indexOf(parts[i], start)
      if (end <= start) continue next
      args.push(message.slice(start, end))
      start = end + parts[i].length
    }
    return (chinese ? zh : en).replace(/\{(\d+)\}/g, (_, index) => args[Number(index)])
  }
  return message
}
