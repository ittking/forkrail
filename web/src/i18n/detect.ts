export const cookie = 'forkrail-locale'
export type Locale = 'en' | 'zh-CN'
export type Preference = Locale | 'auto'

export function preference(raw?: string): Preference {
  return raw === 'en' || raw === 'zh-CN' ? raw : 'auto'
}

export function detect(header = ''): Locale {
  let best = 0
  let locale: Locale = 'en'
  for (const item of header.split(',')) {
    const match = /^\s*(en|zh)(?:-[a-z0-9]+)*(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(item)
    if (!match) continue
    const weight = Number(match[2] ?? 1)
    if (weight > best) {
      best = weight
      locale = match[1].toLowerCase() === 'zh' ? 'zh-CN' : 'en'
    }
  }
  return locale
}
