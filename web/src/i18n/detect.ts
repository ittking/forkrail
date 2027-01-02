export type Locale = 'en' | 'zh-CN'
export type Preference = 'auto' | Locale
export const cookie = 'orbit-locale'

export function preference(value: string | undefined): Preference {
  return value === 'zh-CN' || value === 'en' ? value : 'auto'
}

export function detect(header = ''): Locale {
  let best = 0
  let winner = ''
  for (const item of header.split(',')) {
    const [rawTag, ...params] = item.split(';')
    const tag = rawTag.trim()
    if (!/^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i.test(tag)) continue
    let weight = 1
    for (const param of params) {
      const match = /^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/i.exec(param)
      if (match) weight = Number(match[1])
      else if (/^\s*q\s*=/i.test(param)) weight = 0
    }
    if (weight > best) {
      best = weight
      winner = tag
    }
  }
  return winner.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}
