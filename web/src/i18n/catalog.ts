import en from './en.json'
import zh from './zh-CN.json'

type Module = Record<string, [string, string]>
// The filename scopes each feature's messages. Split pairs once, outside the request handler.
const modules = import.meta.glob<Module>('./modules/*.json', { eager: true, import: 'default' })

function catalog(base: Record<string, Record<string, string>>, index: 0 | 1) {
  const translation = { ...base }
  for (const [file, entries] of Object.entries(modules)) {
    const group = file.split('/').pop()!.slice(0, -5)
    translation[group] = { ...translation[group], ...Object.fromEntries(Object.entries(entries).map(([key, pair]) => [key, pair[index]])) }
  }
  return { translation }
}

export const resources = { en: catalog(en, 0), 'zh-CN': catalog(zh, 1) }
