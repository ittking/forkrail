import type { TFunction } from 'i18next'
import type { Notification } from '#/lib/notify'
import catalog from './modules/notices.json' with { type: 'json' }

type Key = keyof typeof catalog
type Values = Record<string, string>
type Notice = Pick<Notification, 'type' | 'title' | 'body' | 'project'>

// Match only literal templates from words.rs and lib.mjs. The stored fields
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

const months = ['month1', 'month2', 'month3', 'month4', 'month5', 'month6', 'month7', 'month8', 'month9', 'month10', 'month11', 'month12', 'thisMonth'] as const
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
      for (const key of ['attackSeveralServer', 'attackSeveralCloud', 'attackServer', 'attackCloud'] as const) {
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
    case 'budget_reached': {
      const projectBudget = (v: Values) => {
        const paused = match('projectBudgetPaused', v.next, v)
        const warned = match('projectBudgetWarning', v.next, v)
        return !paused && !warned ? null : { ...v, month: phrase(months, v.month), next: say(paused ? 'projectBudgetPaused' : 'projectBudgetWarning', v) }
      }
      const teamBudget = (v: Values) => {
        const next = phrase(['teamBudgetPaused', 'teamBudgetWarning'], v.next)
        return next === v.next ? null : { ...v, month: phrase(months, v.month), next }
      }
      result = render('projectBudgetReached', 'projectBudgetBody', projectBudget, project) ??
        render('projectBudgetPercent', 'projectBudgetBody', projectBudget, project) ??
        render('teamBudgetReached', 'teamBudgetBody', teamBudget) ??
        render('teamBudgetPercent', 'teamBudgetBody', teamBudget)
      break
    }
    case 'project_paused': {
      const pause = (v: Values, titleValues: Values) => {
        const [reason, guard] = endsWith(v.reason, catalog.pausedByGuard[0])
        const team = match('pausedTeamReason', reason)
        const own = match('pausedProjectReason', reason)
        const other = phrase(['pausedOtherReason'], reason)
        if (!team && !own && other === reason) return null
        const cause = v.cause ? match('pausedCause', v.cause) : null
        if (v.cause && !cause) return null
        let projects = v.projects ?? ''
        const count = /^\d+$/.test(titleValues.count) ? Number(titleValues.count) : 0
        if (count > 6) {
          const remaining = String(count - 6)
          const [shown, more] = endsWith(projects, ` and ${remaining} more`)
          if (!more) return null
          projects = say('pausedMore', { projects: shown, remaining })
        }
        return {
          ...v,
          projects,
          reason: (team ? say('pausedTeamReason', team) : own ? say('pausedProjectReason', own) : other) + phrase(['pausedByGuard'], guard),
          cause: cause ? say('pausedCause', cause) : '',
        }
      }
      result = render('pausedTitle', 'pausedBody', pause, project) ?? render('pausedManyTitle', 'pausedManyBody', pause)
      break
    }
    case 'spend_fast': {
      const detailed = render('fastTitle', 'fastBodyWithCause', undefined, project)
      result = detailed && detailed.body !== body ? detailed : render('fastTitle', 'fastBody', undefined, project)
      break
    }
    case 'spend_blind': {
      result = render('billTitle', 'billBody', (v) => ({ ...v, date: phrase(['yesterday'], v.date) })) ??
        render('staleTitle', 'staleBody') ??
        render('uncountedTitle', 'uncountedBody', undefined, project)
      const region = match('blindTitle', title)
      if (region) {
        // The two fallback regions are intentionally different in the producer.
        const shown = match('blindBody', body, { region: region.region === 'a router' ? 'one region' : region.region })
        let extra = shown?.extra ?? ''
        let minutes = ''
        const duration = /^ for \d+ minutes/.exec(extra)
        if (duration) {
          minutes = part('blindMinutes', duration[0])
          extra = extra.slice(duration[0].length)
        }
        const error = extra ? match('blindError', extra) : null
        result = { title: say('blindTitle', region), body: shown && (!extra || error) ? say('blindBody', { ...shown, extra: minutes + (error ? say('blindError', error) : '') }) : body }
      }
      const bill = match('billTitle', title)
      if (bill?.date === 'yesterday' && result) result.title = say('billTitle', { date: say('yesterday') })
      break
    }
    case 'budget_raised':
      result = render('raisedTitle', 'raisedBody', (v) => ({ ...v, month: phrase(months, v.month) }))
      break
  }

  return result ?? { title, body }
}
