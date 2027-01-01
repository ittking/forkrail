import type { TFunction } from 'i18next'
import type { Notification } from '#/lib/notify'
import catalog from './modules/notices.json' with { type: 'json' }

type Key = keyof typeof catalog
type Values = Record<string, string>
type Notice = Pick<Notification, 'type' | 'title' | 'body' | 'project'>

// Match only literal templates from words.rs. The stored fields
// can contain arbitrary user text. Keep opaque captures unchanged.
const templates = new Map(Object.entries(catalog).map(([key, [english]]) => [key, english.split(/{{([a-z]+)}}/i)]))

function match(key: Key, text: string, fixed: Values = {}): Values | null {
  const parts = templates.get(key)!
  if (!text.startsWith(parts[0])) return null
  let offset = parts[0].length
  const values: Values = {}
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i]
    const after = parts[i + 1]
    const known = fixed[name]
    const end = known !== undefined
      ? offset + known.length
      : i + 2 === parts.length
        ? text.length - after.length
        : text.indexOf(after, offset)
    if (end < offset || !text.startsWith(after, end)) return null
    const value = text.slice(offset, end)
    if (known !== undefined && value !== known) return null
    values[name] = value
    offset = end + after.length
  }
  return offset === text.length ? values : null
}

function endsWith(text: string, suffix: string): [string, string] {
  return text.endsWith(suffix) ? [text.slice(0, -suffix.length), suffix] : [text, '']
}

const steps = ['stepPreparing', 'stepInstalling', 'stepBuilding', 'stepPackaging', 'stepPublishing'] as const

export function localizeNotice(n: Notice, t: TFunction, language: string): Pick<Notice, 'title' | 'body'> {
  const { title, body } = n
  if (language !== 'zh-CN' || title.length > 2048 || body.length > 2048) return { title, body }

  const say = (key: Key, values?: Values) => t('notices.' + key, { replace: values ?? {}, nest: false })
  const part = (key: Key, text: string, fixed?: Values) => {
    const values = match(key, text, fixed)
    return values ? say(key, values) : text
  }
  const phrase = (keys: readonly Key[], text: string) => {
    for (const key of keys) if (text === catalog[key][0]) return say(key)
    return text
  }
  const diagnostic = (text: string) => part('diagnostic', text)

  // Match the title first. When the body repeats any value from it, require
  // that value at the same slot before changing the body.
  const render = (titleKey: Key, bodyKey: Key, update: (values: Values, titleValues: Values) => Values | null = (values) => values, fixed?: Values) => {
    const titleValues = match(titleKey, title, fixed)
    if (!titleValues) return null
    const bodyValues = match(bodyKey, body, { ...fixed, ...titleValues })
    const translated = bodyValues && update(bodyValues, titleValues)
    return { title: say(titleKey, titleValues), body: translated ? say(bodyKey, translated) : body }
  }
  const project: Values = n.project === null ? {} : { project: n.project }
  let result: Pick<Notice, 'title' | 'body'> | null = null

  switch (n.type) {
    case 'deployment_failed': {
      const titleValues = match('deploymentTitle', title, project)
      if (!titleValues) break
      result = { title: say('deploymentTitle', titleValues), body }
      const key = body.startsWith('Production deployment ') ? 'productionFailed' : 'previewFailed'
      const prefix = templates.get(key)![0]
      if (!body.startsWith(prefix)) break
      // A commit may contain the word "failed", even right after a parenthesis.
      // Translate only when the reference and optional suffix have one clear split.
      let values: Values | null = null
      for (let at = body.indexOf(' failed', prefix.length); at >= 0; at = body.indexOf(' failed', at + 7)) {
        const ref = body.slice(prefix.length, at)
        if (!/^[^\s()]*?(?: \(.*\))?$/.test(ref)) continue
        const tail = body.slice(at + 7)
        if (tail && !tail.startsWith(' while ') && !tail.startsWith(': ')) continue
        if (values) { values = null; break }
        values = { ref, tail }
      }
      if (values) {
        const colon = values.tail.indexOf(': ')
        const step = colon < 0 ? values.tail : values.tail.slice(0, colon)
        const why = colon < 0 ? '' : values.tail.slice(colon)
        const words = match('failedWhile', step)
        const tail = (words ? say('failedWhile', { step: phrase(steps, words.step) }) : step) + diagnostic(why)
        result.body = say(key, { ref: values.ref, tail })
      }
      break
    }
    case 'certificate_failed': {
      const titleValues = match('certificateTitle', title)
      if (!titleValues) break
      const at = body.lastIndexOf(' The current certificate keeps serving until ')
      const until = at < 0 ? null : match('certificateUntil', body.slice(at))
      const dated = !!until && /^\d{4}-\d{2}-\d{2}$/.test(until.date)
      const main = match('certificateBody', dated ? body.slice(0, at) : body, titleValues)
      result = {
        title: say('certificateTitle', titleValues),
        body: main && (!main.reason || main.reason.startsWith(': '))
          ? say('certificateBody', { ...main, reason: diagnostic(main.reason) }) + (dated ? say('certificateUntil', until) : '')
          : body,
      }
      break
    }
    case 'attack_detected': {
      const attack = (values: Values) => /^(?:[\d,]+)$/.test(values.refused) && (!values.addresses || /^\d+$/.test(values.addresses)) && (!values.blocked || /^, and blocked \d+$/.test(values.blocked))
        ? { ...values, blocked: part('attackBlocked', values.blocked) }
        : null
      for (const key of ['attackSeveralServer', 'attackServer'] as const) {
        const candidate = render('attackTitle', key, attack)
        if (candidate && candidate.body !== body) { result = candidate; break }
        result = candidate ?? result
      }
      break
    }
    case 'server_full':
      result = render('serverDiskTitle', 'serverDiskBody', (v) => {
        if (!/^\d+\.\d GB$/.test(v.free) || !/^\d+\.\d GB$/.test(v.total) || (v.builds && v.builds !== catalog.serverDiskBuilds[0])) return null
        return { ...v, builds: phrase(['serverDiskBuilds'], v.builds) }
      })
      break
    case 'app_disk_full': {
      const next = (v: Values) => {
        const known = phrase(['appDiskNoRoom'], v.next)
        const size = match('appDiskEnlarge', v.next)
        if (!/^\d+(?:\.\d)? (?:MB|GB)$/.test(v.free) || !/^\d+$/.test(v.total) || (known === v.next && !(size && /^\d+$/.test(size.size)))) return null
        return { ...v, next: size ? say('appDiskEnlarge', size) : known }
      }
      result = render('appDiskFullTitle', 'appDiskFullBody', next, project) ??
        render('appDiskLowTitle', 'appDiskLowBody', next, project)
      break
    }
    case 'app_busy':
      result = render('busyTitle', 'busyBody', (v) => {
        const next = phrase(['busyOverflow', 'busyCapacity'], v.next)
        return next === v.next ? null : { ...v, next }
      }, project)
      break
    case 'overflow_failed':
      result = render('overflowTitle', 'overflowBody', (v) => {
        const [beforeRate, rate] = endsWith(v.tail, catalog.overflowRate[0])
        const hasRate = !!rate && beforeRate.includes('answered 429')
        const why = hasRate ? beforeRate : v.tail
        return why && !why.startsWith(': ') ? null : { ...v, tail: diagnostic(why) + (hasRate ? say('overflowRate') : '') }
      }, project)
      break
    case 'backup_failed':
      result = render('backupTitle', 'backupBody', (v) => v.reason && !v.reason.startsWith(': ') ? null : { ...v, reason: diagnostic(v.reason) })
      break
  }

  return result ?? { title, body }
}
