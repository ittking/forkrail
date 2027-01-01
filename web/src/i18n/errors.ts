import messages from './messages.json' with { type: 'json' }
import templates from './error-templates.json' with { type: 'json' }

// Only match known UI errors. Never translate an arbitrary substring of a diagnostic.
const fixed = new Map<string, string>(Object.entries(messages))
// More specific templates (e.g. a project limit) take precedence over generic limits.
const patterns = Object.entries(templates).map(([source, target]) => ({
  parts: source.split(/\{\d+\}/), target,
})).sort((a, b) => b.parts.join('').length - a.parts.join('').length)

export function localizeError(message: string, language: string): string {
  if (language !== 'zh-CN' || !message || typeof message !== 'string') return message
  const known = fixed.get(message)
  if (known) return known
  if (message.length > 2048 || message.includes('\n')) return message
  // Literal delimiters only, even when a value contains a regexp or another placeholder.
  next: for (const { parts, target } of patterns) {
    if (!message.startsWith(parts[0]) || !message.endsWith(parts[parts.length - 1])) continue
    let start = parts[0].length
    const args: string[] = []
    for (let i = 1; i < parts.length; i++) {
      const end = i === parts.length - 1 ? message.length - parts[i].length : message.indexOf(parts[i], start)
      if (end <= start) continue next
      args.push(message.slice(start, end))
      start = end + parts[i].length
    }
    return target.replace(/\{(\d+)\}/g, (_, index) => args[Number(index)])
  }
  return message
}
