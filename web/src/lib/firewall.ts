/*
 * A project's firewall as the pages see it: the configuration's shape
 * (crates/common/src/firewall.rs in forkrail/forkrail), what the control
 * function answers (crates/cli/src/firewall.rs), what the access log says the
 * firewall did with each request, and the ops checked before anything goes
 * to the control function, which checks them again. Nothing here reaches AWS:
 * the pages use it too.
 */

import type { TFunction } from 'i18next'
import type { FirewallOp } from '../server/control'
import { DEFAULT_RULES, type DefaultRulesView, asFwRule, defaultRuleByLogId, defaultRuleName } from './default-rules.ts'
import { GROUP_CHANGES, type FwRuleGroup } from './rule-groups.ts'

/* ── the configuration ───────────────────────────────────────── */

export type ConditionValue = string | string[] | number
export type FwCondition = { type: string; op: string; neg?: boolean; key?: string; value?: ConditionValue }
export type FwGroup = { conditions: FwCondition[] }
export type FwAction = 'log' | 'deny' | 'challenge' | 'bypass' | 'rate_limit' | 'redirect'
export type OverAction = 'rate_limit' | 'deny' | 'challenge' | 'log'
export type RateAlgo = 'fixed_window' | 'token_bucket'
export type FwRateLimit = { algo: RateAlgo; window: number; limit: number; keys: string[]; action?: OverAction }
export type FwMitigate = { action: FwAction; redirect?: { location: string; permanent?: boolean }; actionDuration?: string; bypassSystem?: boolean; rateLimit?: FwRateLimit }
export type FwRule = { id: string; name: string; description?: string; active: boolean; conditionGroup: FwGroup[]; action: { mitigate: FwMitigate }; group?: string /* its group's id */ }
export type IpAction = 'deny' | 'challenge' | 'log' | 'bypass'
export type IpBlock = { id: string; hostname: string; ip: string; notes?: string; action: IpAction }
export type FwConfig = { firewallEnabled: boolean; rules: FwRule[]; ips: IpBlock[]; lists?: Record<string, string[]>; managedRules?: Record<string, unknown>; groups?: FwRuleGroup[] /* lib/rule-groups.ts */ }

/** One thing publishing would change, as `get`'s `pending` and `diff` list them. */
export type FwChange = {
  kind: 'firewall' | 'rule' | 'ip' | 'list' | 'group'
  change: 'on' | 'off' | 'added' | 'changed' | 'removed' | 'moved'
  id?: string
  label?: string
  before?: unknown
  after?: unknown
  from?: number
  to?: number
  /** The groups a rule moves between, by name; null for none (lib/rule-groups.ts). */
  group?: { from: string | null; to: string | null }
}

/** `get`: a version's configuration (the draft, else what's live), and what the draft changes. */
export type FwView = { project: string; version: string | null; live: string | null; staging: string | null; config: FwConfig; pending: FwChange[] }
export type FwVersion = { id: string; count: number; created: string; created_by?: string | null; note?: string | null; published?: string | null; live: boolean; staging: boolean }
export type FwVersions = { live: string | null; staging: string | null; versions: FwVersion[] }
export type FwDiff = { from: string | null; to: string | null; changes: FwChange[] }
export type FwStaged = { staging: string; config: FwConfig }
export type FwPublished = { project: string; live: string; rules: number; ips: number; regions?: string[] }
export type FwTest = {
  action: 'allow' | FwAction
  rule: string | null
  name: string | null
  answer: { status: number | null; location?: string; challenge?: boolean; hold_s?: number | null }
  counted: { rule: string; name: string | null; limit: number; window_s: number }[]
}

/** An address or range the system mitigations leave alone, on one domain or every host (`*`). */
export type SystemBypass = { id: string; source_ip: string; domain: string; note: string; added_by?: string | null; added_at?: string | null }

/** What applies at once: attack mode (until, in Unix seconds) and the system bypasses. */
export type Mitigations = {
  project: string | null
  attack_mode: boolean
  attack_mode_until: number | null
  paused: boolean
  paused_until: number | null
  changed_by?: string | null
  changed_at?: string | null
  system_bypass: SystemBypass[]
  /** The limits on each address in force on every router: the install's, or with a project its own (`project` set). */
  limits?: ShieldLimits
  /** A project's default rules (lib/default-rules.ts). */
  default_rules?: DefaultRulesView | null
}

/** The system mitigations' limits: what's in force, and the routers' own. */
export type ShieldLimits = {
  connections: number
  requests: number
  window_s: number
  block_s: number
  defaults: { connections: number; requests: number; block_s: number }
  custom: boolean
  /** A project's own: whose they are (`defaults` are then the install's), and the most it may set (crates/common/src/routes.rs `PROJECT_SHIELD_MAX`). */
  project?: string
  max?: { connections: number; requests: number }
}
/** What each limit may be set to (crates/common/src/routes.rs). */
export const SHIELD_RANGES = { connections: [16, 65_536], requests: [100, 1_000_000], block_s: [60, 86_400] } as const

export const emptyConfig = (): FwConfig => ({ firewallEnabled: true, rules: [], ips: [] })

/* ── ops ─────────────────────────────────────────────────────── */

/** A project's firewall ops; the install's are its owners', from the CLI. */
export const FIREWALL_OPS = ['get', 'versions', 'change', 'replace', 'diff', 'publish', 'restore', 'discard', 'test', 'mitigations', 'attack_mode', 'system_bypass_add', 'system_bypass_remove', 'limits', 'default_rules', 'default_rule'] as const
/** The ops that only look: anyone's. The rest are a member's (server/roles.ts). */
export const FIREWALL_LOOKS: readonly string[] = ['get', 'versions', 'diff', 'test', 'mitigations']
/** The changes `change` takes, as the control function names them. */
export const CHANGE_ACTIONS = ['rules.insert', 'rules.update', 'rules.remove', 'rules.priority', 'rules.active', 'ip.insert', 'ip.update', 'ip.remove', 'firewallEnabled', 'lists.set', 'lists.remove', ...GROUP_CHANGES] as const

const PROJECT = /^[a-z0-9-]{1,40}$/
const VERSION = /^(live|staging|[\w-]{1,64})$/
/** One call's changes at most: what one call to the control function carries. */
const MAX_OP_BYTES = 2 * 1024 * 1024

/** One op on a project's firewall, checked: refuses anything the control function wouldn't take. */
export function checkFirewallOp(d: unknown): { project: string; request: FirewallOp } {
  const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>
  const r = (o.request && typeof o.request === 'object' ? o.request : {}) as Record<string, unknown>
  if (typeof o.project !== 'string' || !PROJECT.test(o.project)) throw new Error('Not a valid project name')
  const op = FIREWALL_OPS.find((x) => x === r.op)
  if (!op) throw new Error(`op: one of ${FIREWALL_OPS.join(', ')}`)
  if (JSON.stringify(r).length > MAX_OP_BYTES) throw new Error('That change is too large to send at once: use `forkrail firewall`')
  const version = (v: unknown) => {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v !== 'string' || !VERSION.test(v)) throw new Error('Not a valid version')
    return v
  }
  const text = (v: unknown, max: number, what: string) => {
    if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error(`${what}: up to ${max} characters`)
    return v.trim()
  }
  let request: FirewallOp
  switch (op) {
    case 'get':
      request = { op, version: version(r.version) }
      break
    case 'versions':
    case 'mitigations':
    case 'discard':
      request = { op }
      break
    case 'change': {
      const changes = Array.isArray(r.changes) ? r.changes : []
      if (!changes.length || changes.length > 100) throw new Error('changes: 1 to 100 of them')
      request = {
        op,
        changes: changes.map((c) => {
          const x = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
          if (!CHANGE_ACTIONS.includes(x.action as (typeof CHANGE_ACTIONS)[number])) throw new Error(`Not a change the firewall takes: ${String(x.action)}`)
          if (x.id !== undefined && (typeof x.id !== 'string' || x.id.length > 200)) throw new Error('Not a valid id')
          return { action: x.action as string, ...(x.id !== undefined ? { id: x.id as string } : {}), ...(x.value !== undefined ? { value: x.value } : {}) }
        }),
      }
      break
    }
    case 'replace':
      if (!r.config || typeof r.config !== 'object') throw new Error('config: a firewall configuration')
      request = { op, config: r.config }
      break
    case 'diff':
      request = { op, from: version(r.from), to: version(r.to) }
      break
    case 'publish':
      request = { op, version: version(r.version) }
      break
    case 'restore': {
      const v = version(r.version)
      if (!v) throw new Error('Restore needs a version')
      request = { op, version: v }
      break
    }
    case 'test': {
      const headers: Record<string, string> = {}
      if (r.headers && typeof r.headers === 'object') {
        for (const [k, v] of Object.entries(r.headers as Record<string, unknown>).slice(0, 50)) if (typeof v === 'string') headers[k] = v
      }
      request = {
        op,
        url: text(r.url, 4096, 'url'),
        method: typeof r.method === 'string' ? r.method.slice(0, 16) : undefined,
        headers: Object.keys(headers).length ? headers : undefined,
        ip: typeof r.ip === 'string' && r.ip.trim() ? r.ip.trim().slice(0, 64) : undefined,
        country: typeof r.country === 'string' && /^[A-Za-z]{2}$/.test(r.country) ? r.country.toUpperCase() : undefined,
        asn: typeof r.asn === 'number' && Number.isInteger(r.asn) && r.asn > 0 ? r.asn : undefined,
        environment: r.environment === 'preview' ? 'preview' : r.environment === 'production' ? 'production' : undefined,
        version: version(r.version),
      }
      break
    }
    case 'attack_mode':
      if (r.off === true) request = { op, off: true }
      else if (r.duration === '1h' || r.duration === '6h' || r.duration === '24h') request = { op, duration: r.duration }
      else throw new Error('Attack mode lasts 1h, 6h or 24h')
      break
    case 'system_bypass_add':
      request = {
        op,
        source_ip: text(r.source_ip, 64, 'Address'),
        domain: typeof r.domain === 'string' && r.domain.trim() ? r.domain.trim().slice(0, 253) : '*',
        note: typeof r.note === 'string' ? r.note.slice(0, 200) : '',
      }
      break
    case 'system_bypass_remove':
      request = { op, id: text(r.id, 64, 'Bypass') }
      break
    // A project's default rules as a whole, or one of them, on or off (lib/default-rules.ts).
    case 'default_rules':
      if (typeof r.on !== 'boolean') throw new Error('on: true or false')
      request = { op, on: r.on }
      break
    case 'default_rule':
      if (typeof r.id !== 'string' || !DEFAULT_RULES.some((d) => d.id === r.id)) throw new Error('Not one of the default rules')
      if (typeof r.on !== 'boolean') throw new Error('on: true or false')
      request = { op, id: r.id, on: r.on }
      break
    case 'limits': {
      const limit = (k: keyof typeof SHIELD_RANGES, what: string) => {
        const v = r[k]
        if (v === undefined || v === null) return undefined
        const [lo, hi] = SHIELD_RANGES[k]
        if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error(`${what}: from ${lo.toLocaleString('en-US')} to ${hi.toLocaleString('en-US')}`)
        return v
      }
      request = {
        op,
        connections: limit('connections', 'Connections per address'),
        requests: limit('requests', 'Requests per address in 10 seconds'),
        block_s: limit('block_s', 'Block length in seconds'),
        reset: r.reset === true,
      }
      break
    }
  }
  return { project: o.project, request }
}

/* ── what the firewall did, as the access log says ───────────── */

/** A request's firewall action in the logs (`''` is none: allowed), in the order the pages list them. */
export const TRAFFIC_ACTIONS = ['allowed', 'log', 'bypass', 'redirect', 'challenge', 'rate_limit', 'deny', 'held'] as const
export type TrafficAction = (typeof TRAFFIC_ACTIONS)[number]

/** The actions that answered a request instead of the deployment: the Blocked list. */
export const ACTED: TrafficAction[] = ['deny', 'challenge', 'rate_limit', 'held', 'redirect']
/** The actions that kept a request from the deployment: what a row's "blocked" counts. */
export const STOPPED: TrafficAction[] = ['deny', 'challenge', 'rate_limit', 'held']

/** Each action's name and lamp. Allowed is the charts' own colour; none uses the signal colour, which means live. */
export const ACTION_META: Record<TrafficAction, { label: string; short: string; color: string; about: string }> = {
  allowed: { label: 'fire.allowed', short: 'fire.allowed', color: 'var(--series)', about: 'fire.allowedAbout' },
  log: { label: 'fire.logged', short: 'fire.log', color: 'var(--tint-blue)', about: 'fire.loggedAbout' },
  bypass: { label: 'fire.bypassed', short: 'fire.bypass', color: 'var(--success)', about: 'fire.bypassedAbout' },
  redirect: { label: 'fire.redirected', short: 'fire.redirect', color: 'var(--tint-teal)', about: 'fire.redirectedAbout' },
  challenge: { label: 'fire.challenged', short: 'fire.challenge', color: 'var(--warning)', about: 'fire.challengedAbout' },
  rate_limit: { label: 'fire.rateLimited', short: 'fire.rateLimit', color: 'var(--tint-rose)', about: 'fire.rateLimitedAbout' },
  deny: { label: 'fire.denied', short: 'fire.deny', color: 'var(--error)', about: 'fire.deniedAbout' },
  held: { label: 'fire.held', short: 'fire.held', color: 'color-mix(in oklch, var(--error) 50%, var(--muted-foreground))', about: 'fire.heldAbout' },
}

export const actionOf = (logged: string): TrafficAction => (logged === '' ? 'allowed' : (TRAFFIC_ACTIONS as readonly string[]).includes(logged) ? (logged as TrafficAction) : 'log')
/** The value the access log has for an action. */
export const loggedAs = (a: TrafficAction) => (a === 'allowed' ? '' : a)

export type ActionCounts = Record<TrafficAction, number>
export const noCounts = (): ActionCounts => ({ allowed: 0, log: 0, bypass: 0, redirect: 0, challenge: 0, rate_limit: 0, deny: 0, held: 0 })

/* ── windows and dimensions ──────────────────────────────────── */

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export const FW_RANGES = {
  '1h': { ms: HOUR, bucketMs: 2 * MIN, label: 'fire.lastHour', short: 'fire.shortHour' },
  '24h': { ms: DAY, bucketMs: 30 * MIN, label: 'fire.lastDay', short: 'fire.shortDay' },
  '7d': { ms: 7 * DAY, bucketMs: 4 * HOUR, label: 'fire.lastWeek', short: 'fire.shortWeek' },
} as const
export type FwRange = keyof typeof FW_RANGES
export const isFwRange = (v: unknown): v is FwRange => typeof v === 'string' && Object.hasOwn(FW_RANGES, v)

/** A window of whole buckets, the last one still filling. */
export function fwWindow(range: FwRange, now: number) {
  const { ms, bucketMs } = FW_RANGES[range]
  const to = Math.ceil(now / bucketMs) * bucketMs
  return { from: to - ms, to, bucketMs }
}

/** What traffic can be listed by, busiest first. */
export const DIMENSIONS = {
  ip: { label: 'fire.ipAddress', plural: 'fire.ipAddresses' },
  ja4: { label: 'fire.ja4Fingerprint', plural: 'fire.ja4Fingerprints' },
  asn: { label: 'fire.network', plural: 'fire.networks' },
  country: { label: 'fire.country', plural: 'fire.countries' },
  path: { label: 'fire.path', plural: 'fire.paths' },
  agent: { label: 'fire.userAgent', plural: 'fire.userAgents' },
  host: { label: 'fire.host', plural: 'fire.hosts' },
  rule: { label: 'fire.rule', plural: 'fire.rules' },
} as const
export type Dimension = keyof typeof DIMENSIONS
export const DIMENSION_KEYS = Object.keys(DIMENSIONS) as Dimension[]
export const isDimension = (v: unknown): v is Dimension => typeof v === 'string' && Object.hasOwn(DIMENSIONS, v)

/** One value of a dimension: how many requests, and what the firewall did with them. */
export type TopRow = { value: string; label?: string; requests: number; clients: number; actions: ActionCounts; spark?: number[] }
/** How many points a row's trend line has: the window in equal parts. */
export const SPARK_POINTS = 24
export type TopList = { total: number; rows: TopRow[] }

/** Requests by action, bucket by bucket. */
export type ActionBucket = { t: number; counts: ActionCounts }

export type FwOverview = {
  from: number
  to: number
  bucketMs: number
  totals: ActionCounts
  clients: number
  buckets: ActionBucket[]
  /** The rules and IP blocks that matched most, by id (`attack_mode` for attack mode). */
  rules: { rule: string; action: TrafficAction; requests: number; clients: number }[]
}

export type FwInspect = { from: number; to: number; bucketMs: number; totals: ActionCounts; clients: number; buckets: ActionBucket[]; breakdown: TopRow[] }

/** A request the firewall answered. */
export type FwEvent = {
  id: string
  time: number
  client: string
  country: string
  asn: number
  asOrg: string
  method: string
  host: string
  path: string
  action: TrafficAction
  rule: string
  status: number
  totalMs: number
  ja4: string
  agent: string
}
export const EVENTS_PAGE = 50

/** The system mitigations, router-wide, over a window. */
export type ShieldAddress = { ip: string; requests: number; connections: number; blocks: number; first: number; last: number; blockedUntil: number | null; regions: string[] }
export type ShieldEpisode = { time: number; region: string; router: string; refused: number; blocks: number; addresses: number }
export type ShieldBucket = { t: number; requests: number; connections: number; blocks: number }
export type FwShield = {
  from: number
  to: number
  bucketMs: number
  totals: { requests: number; connections: number; blocks: number; addresses: number }
  buckets: ShieldBucket[]
  addresses: ShieldAddress[]
  episodes: ShieldEpisode[]
}

/** A condition that matches one value of a dimension, for "Rate limit…" (none for a rule). */
export function conditionFor(dim: Dimension, value: string): FwCondition | null {
  switch (dim) {
    case 'ip':
      return { type: 'ip_address', op: 'eq', value }
    case 'ja4':
      return { type: 'ja4_digest', op: 'eq', value }
    case 'asn':
      return { type: 'geo_as_number', op: 'eq', value }
    case 'country':
      return { type: 'geo_country', op: 'eq', value }
    case 'path':
      return { type: 'path', op: 'eq', value }
    case 'agent':
      return { type: 'user_agent', op: 'eq', value }
    case 'host':
      return { type: 'host', op: 'eq', value }
    default:
      return null
  }
}

/* ── the rule editor's vocabulary ────────────────────────────── */

export type ConditionKind = 'text' | 'keyed' | 'choice' | 'ip' | 'number'

export type ConditionType = { value: string; label: string; group: 'Request' | 'Client' | 'Where it runs' | 'Your app'; kind: ConditionKind; placeholder: string; hint?: string; choices?: string[] }

export const CONDITION_TYPES: ConditionType[] = [
  { value: 'path', label: 'fire.path', group: 'Request', kind: 'text', placeholder: '/api/login', hint: 'fire.decodedPathHint' },
  { value: 'raw_path', label: 'fire.rawPath', group: 'Request', kind: 'text', placeholder: '/api/%2e%2e/', hint: 'fire.rawPathHint' },
  { value: 'target_path', label: 'fire.targetPath', group: 'Request', kind: 'text', placeholder: '/index.html', hint: 'fire.targetPathHint' },
  { value: 'method', label: 'fire.method', group: 'Request', kind: 'choice', placeholder: 'POST', choices: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] },
  { value: 'host', label: 'fire.host', group: 'Request', kind: 'text', placeholder: 'api.example.com' },
  { value: 'user_agent', label: 'fire.userAgent', group: 'Request', kind: 'text', placeholder: 'python-requests' },
  { value: 'header', label: 'fire.header', group: 'Request', kind: 'keyed', placeholder: 'fire.valuePlaceholder' },
  { value: 'query', label: 'fire.query', group: 'Request', kind: 'keyed', placeholder: 'fire.valuePlaceholder' },
  { value: 'cookie', label: 'fire.cookie', group: 'Request', kind: 'keyed', placeholder: 'fire.valuePlaceholder' },
  { value: 'protocol', label: 'fire.protocol', group: 'Request', kind: 'choice', placeholder: 'HTTP/2.0', choices: ['HTTP/1.1', 'HTTP/2.0'] },
  { value: 'scheme', label: 'fire.scheme', group: 'Request', kind: 'choice', placeholder: 'https', choices: ['https', 'http'] },
  { value: 'ip_address', label: 'fire.ipAddress', group: 'Client', kind: 'ip', placeholder: '203.0.113.0/24', hint: 'fire.ipConditionHint' },
  { value: 'ja4_digest', label: 'fire.ja4Fingerprint', group: 'Client', kind: 'text', placeholder: 't13d1516h2_8daaf6152771_e5627efa2ab1', hint: 'fire.ja4ConditionHint' },
  { value: 'geo_country', label: 'fire.country', group: 'Client', kind: 'text', placeholder: 'US', hint: 'fire.countryConditionHint' },
  { value: 'geo_continent', label: 'fire.continent', group: 'Client', kind: 'choice', placeholder: 'EU', choices: ['AF', 'AN', 'AS', 'EU', 'NA', 'OC', 'SA'] },
  { value: 'geo_country_region', label: 'fire.region', group: 'Client', kind: 'text', placeholder: 'California', hint: 'fire.regionConditionHint' },
  { value: 'geo_city', label: 'fire.city', group: 'Client', kind: 'text', placeholder: 'Frankfurt am Main' },
  { value: 'geo_as_number', label: 'fire.asNumber', group: 'Client', kind: 'number', placeholder: '14061', hint: 'fire.asConditionHint' },
  { value: 'environment', label: 'fire.environment', group: 'Where it runs', kind: 'choice', placeholder: 'fire.production', choices: ['production', 'preview'] },
  { value: 'region', label: 'fire.routerRegion', group: 'Where it runs', kind: 'text', placeholder: 'us-east-1' },
  { value: 'rate_limit_api_id', label: 'fire.rateLimitApiId', group: 'Your app', kind: 'text', placeholder: 'update-object', hint: 'fire.rateLimitApiHint' },
]

export const conditionType = (type: string): ConditionType => CONDITION_TYPES.find((t) => t.value === type) ?? { value: type, label: type, group: 'Request', kind: 'text', placeholder: 'fire.valuePlaceholder' }

/** Operators, with words that read after the parameter. `neg` turns any of them around. */
export const OPERATORS: Record<string, { label: string; values: 'one' | 'many' | 'none' | 'number' | 'list' }> = {
  eq: { label: 'fire.operatorEquals', values: 'one' },
  inc: { label: 'fire.operatorAnyOf', values: 'many' },
  pre: { label: 'fire.operatorStartsWith', values: 'one' },
  suf: { label: 'fire.operatorEndsWith', values: 'one' },
  sub: { label: 'fire.operatorContains', values: 'one' },
  re: { label: 'fire.operatorRegex', values: 'one' },
  ex: { label: 'fire.operatorPresent', values: 'none' },
  nex: { label: 'fire.operatorMissing', values: 'none' },
  gt: { label: 'fire.operatorGreater', values: 'number' },
  gte: { label: 'fire.operatorAtLeast', values: 'number' },
  lt: { label: 'fire.operatorLess', values: 'number' },
  lte: { label: 'fire.operatorAtMost', values: 'number' },
  list: { label: 'fire.operatorInList', values: 'list' },
  neq: { label: 'fire.operatorNotEqual', values: 'one' },
  ninc: { label: 'fire.operatorNoneOf', values: 'many' },
}

/** The operators offered for a kind of parameter; one a saved rule already uses is kept too. */
export function operatorsFor(kind: ConditionKind, current?: string, hasLists = false): string[] {
  const base: Record<ConditionKind, string[]> = {
    text: ['eq', 'inc', 'pre', 'suf', 'sub', 're'],
    keyed: ['ex', 'nex', 'eq', 'inc', 'pre', 'suf', 'sub', 're'],
    choice: ['eq', 'inc', 're'],
    ip: ['eq', 'inc', ...(hasLists ? ['list'] : [])],
    number: ['eq', 'inc', 'gt', 'gte', 'lt', 'lte'],
  }
  const list = base[kind]
  return current && !list.includes(current) && OPERATORS[current] ? [...list, current] : list
}

/** The parameters with words of their own in a summary. */
const PARAM_WORDS: Record<string, string> = { ip_address: 'fire.ipAbbreviation', geo_country: 'fire.countryLower', geo_as_number: 'fire.asAbbreviation', ja4_digest: 'fire.ja4Label', user_agent: 'fire.userAgentLower', geo_continent: 'fire.continentLower', geo_city: 'fire.cityLower', geo_country_region: 'fire.regionLower' }

export function valueText(v: ConditionValue | undefined) {
  if (v === undefined) return ''
  return Array.isArray(v) ? v.join(', ') : String(v)
}

/** A condition in a few words: `path starts with /admin`, `not country equals US`, `header x-api-key is present`. */
export function describeCondition(c: FwCondition, t: TFunction) {
  const type = conditionType(c.type)
  const field = PARAM_WORDS[c.type] ? t(PARAM_WORDS[c.type]) : t(type.label, { defaultValue: c.type }).toLowerCase()
  const what = c.key ? `${field} ${c.key}` : field
  const op = OPERATORS[c.op] ? t(OPERATORS[c.op].label) : c.op
  const values = OPERATORS[c.op]?.values === 'none' ? '' : ` ${valueText(c.value)}`
  return `${c.neg ? t('fire.negationPrefix') : ''}${what} ${op}${values}`
}

/** What a rule does, in a word or two: `Deny for 1h`, `Rate limit 100 / 60s`. */
export function describeAction(m: FwMitigate, t: TFunction) {
  switch (m.action) {
    case 'rate_limit': {
      const rl = m.rateLimit
      return rl ? t('fire.ratePerWindow', { limit: num(rl.limit), window: windowText(rl.window, t) }) : t('fire.rateLimit')
    }
    case 'redirect':
      return m.redirect ? t('fire.redirectSummary', { status: m.redirect.permanent ? '301' : '307', location: m.redirect.location }) : t('fire.redirect')
    default: {
      const action = RULE_ACTIONS[m.action] ? t(RULE_ACTIONS[m.action].label) : m.action
      return m.actionDuration ? t('fire.actionWithHold', { action, duration: holdText(m.actionDuration, t) }) : action
    }
  }
}

const num = (n: number) => n.toLocaleString('en-US')

export function windowText(s: number, t: TFunction) {
  if (s % 3600 === 0) return s === 3600 ? t('fire.hour') : t('fire.durationHours', { count: s / 3600 })
  if (s % 60 === 0) return s === 60 ? t('fire.minute') : t('fire.durationMinutes', { count: s / 60 })
  return t('fire.durationSeconds', { count: s })
}

/** What a rule may do, as the editor offers it. */
export const RULE_ACTIONS: Record<FwAction, { label: string; about: string; traffic: TrafficAction }> = {
  deny: { label: 'fire.deny', about: 'fire.denyAbout', traffic: 'deny' },
  challenge: { label: 'fire.challenge', about: 'fire.challengeAbout', traffic: 'challenge' },
  rate_limit: { label: 'fire.rateLimit', about: 'fire.rateLimitAbout', traffic: 'rate_limit' },
  redirect: { label: 'fire.redirect', about: 'fire.redirectAbout', traffic: 'redirect' },
  log: { label: 'fire.log', about: 'fire.logAbout', traffic: 'log' },
  bypass: { label: 'fire.bypass', about: 'fire.bypassAbout', traffic: 'bypass' },
}
export const RULE_ACTION_ORDER: FwAction[] = ['deny', 'challenge', 'rate_limit', 'redirect', 'log', 'bypass']

export const IP_ACTIONS: Record<IpAction, string> = { deny: 'fire.deny', challenge: 'fire.challenge', log: 'fire.log', bypass: 'fire.bypassRules' }

/** How long a deny or challenge holds the client's address. */
export const HOLDS = ['1m', '5m', '15m', '30m', '1h'] as const

export const OVER_ACTIONS: Record<OverAction, string> = { rate_limit: 'fire.overLimit429', deny: 'fire.overLimit403', challenge: 'fire.challenge', log: 'fire.logOnly' }

/** What makes requests one client's for a rate limit. `header:`, `cookie:` and `query:` take a name. */
export const RATE_KEYS: { value: string; label: string }[] = [
  { value: 'ip', label: 'fire.ipAddress' },
  { value: 'ja4', label: 'fire.ja4Label' },
  { value: 'user_agent', label: 'fire.userAgent' },
  { value: 'asn', label: 'fire.networkAs' },
  { value: 'country', label: 'fire.country' },
  { value: 'path', label: 'fire.path' },
  { value: 'host', label: 'fire.host' },
]
export const NAMED_KEYS = ['header', 'cookie', 'query'] as const
export const MAX_RATE_KEYS = 8
export const WINDOW_PRESETS = [10, 60, 300, 600, 3600]

/** The limits the engine checks, so the editor can say so before the server does. */
export const LIMITS = { name: 160, description: 256, groups: 25, conditions: 65, values: 75, minWindow: 10, maxWindow: 3600, maxLimit: 10_000_000, notes: 500 }

/** Why a condition can't be saved, or null. */
export function conditionProblem(c: FwCondition, t: TFunction): string | null {
  const type = conditionType(c.type)
  const o = OPERATORS[c.op]
  if (!o) return t('fire.validationConditionOperator', { field: t(type.label, { defaultValue: c.type }).toLowerCase() })
  if (type.kind === 'keyed' && !c.key?.trim()) return t('fire.validationConditionKey', { field: t(type.label, { defaultValue: c.type }).toLowerCase() })
  if (o.values === 'none') return null
  const v = c.value
  if (o.values === 'many') {
    const list = Array.isArray(v) ? v : typeof v === 'string' ? splitValues(v) : []
    if (!list.length) return t('fire.validationConditionValues', { field: t(type.label, { defaultValue: c.type }).toLowerCase() })
    if (list.length > LIMITS.values) return t('fire.validationMaxValues', { max: LIMITS.values })
    return null
  }
  if (v === undefined || String(v).trim() === '') return t('fire.validationConditionValue', { field: t(type.label, { defaultValue: c.type }).toLowerCase() })
  if (o.values === 'number' && !Number.isFinite(Number(v))) return t('fire.validationConditionNumber', { field: t(type.label, { defaultValue: c.type }), operator: t(o.label) })
  if (c.op === 're') {
    try {
      new RegExp(String(v))
    } catch {
      return t('fire.validationRegex', { pattern: String(v) })
    }
  }
  return null
}

/** Several values typed in one box: by commas or lines. */
export function splitValues(text: string) {
  return text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Why a rule can't be saved, or null. The control function checks everything again. */
export function ruleProblem(r: FwRule, t: TFunction): string | null {
  if (!r.name.trim()) return t('fire.validationRuleName')
  if (r.name.length > LIMITS.name) return t('fire.validationRuleNameLength', { max: LIMITS.name })
  if (!r.conditionGroup.length) return t('fire.validationAddCondition')
  if (r.conditionGroup.length > LIMITS.groups) return t('fire.validationMaxGroups', { max: LIMITS.groups })
  for (const g of r.conditionGroup) {
    if (!g.conditions.length) return t('fire.validationGroupCondition')
    if (g.conditions.length > LIMITS.conditions) return t('fire.validationConditionsPerGroup', { max: LIMITS.conditions })
    for (const c of g.conditions) {
      const p = conditionProblem(c, t)
      if (p) return p
    }
  }
  const m = r.action.mitigate
  if (m.action === 'redirect') {
    const loc = m.redirect?.location.trim() ?? ''
    if (!loc) return t('fire.validationRedirectDestination')
    if (!loc.startsWith('/') && !/^https?:\/\//.test(loc)) return t('fire.validationRedirectUrl')
  }
  if (m.action === 'rate_limit') {
    const rl = m.rateLimit
    if (!rl) return t('fire.validationRateLimit')
    if (!Number.isInteger(rl.window) || rl.window < LIMITS.minWindow || rl.window > LIMITS.maxWindow) return t('fire.validationRateWindow', { min: LIMITS.minWindow, max: num(LIMITS.maxWindow) })
    if (!Number.isInteger(rl.limit) || rl.limit < 1 || rl.limit > LIMITS.maxLimit) return t('fire.validationRateRequests', { max: num(LIMITS.maxLimit) })
    if (!rl.keys.length) return t('fire.validationRateClient')
    if (rl.keys.length > MAX_RATE_KEYS) return t('fire.validationMaxRateKeys', { max: MAX_RATE_KEYS })
    if (rl.keys.some((k) => /:$/.test(k))) return t('fire.validationRateKeyName')
    if (rl.action === 'log' && m.actionDuration) return t('fire.validationLogHold')
  }
  return null
}

/** A new rule's starting point. */
export function blankRule(): FwRule {
  return { id: '', name: '', active: true, conditionGroup: [{ conditions: [{ type: 'path', op: 'pre', value: '' }] }], action: { mitigate: { action: 'deny' } } }
}

/** The rule as the control function takes it: ids and empty fields left out. */
export function ruleBody(r: FwRule): Omit<FwRule, 'id'> {
  const m = r.action.mitigate
  const mitigate: FwMitigate = { action: m.action }
  if (m.bypassSystem !== undefined) mitigate.bypassSystem = m.bypassSystem
  if (m.action === 'redirect' && m.redirect) mitigate.redirect = { location: m.redirect.location.trim(), permanent: !!m.redirect.permanent }
  if (m.action === 'rate_limit' && m.rateLimit) {
    // 429 is what a rate limit answers when it names nothing else.
    const { action, ...rest } = m.rateLimit
    mitigate.rateLimit = action && action !== 'rate_limit' ? { ...rest, action } : rest
  }
  if (m.actionDuration && (m.action === 'deny' || m.action === 'challenge' || (m.action === 'rate_limit' && m.rateLimit?.action !== 'log'))) mitigate.actionDuration = m.actionDuration
  return {
    name: r.name.trim(),
    ...(r.description?.trim() ? { description: r.description.trim() } : {}),
    active: r.active,
    conditionGroup: r.conditionGroup.map((g) => ({
      conditions: g.conditions.map((c) => {
        const o = OPERATORS[c.op]
        const out: FwCondition = { type: c.type, op: c.op }
        if (c.neg) out.neg = true
        if (conditionType(c.type).kind === 'keyed' && c.key) out.key = c.key.trim()
        if (o?.values === 'many') out.value = Array.isArray(c.value) ? c.value : splitValues(String(c.value ?? ''))
        else if (o?.values === 'number') out.value = Number(c.value)
        else if (o?.values !== 'none' && c.value !== undefined) out.value = typeof c.value === 'string' ? c.value.trim() : c.value
        return out
      }),
    })),
    action: { mitigate },
  }
}

/** A rule's or IP block's name for an id the logs carry. */
export function ruleLabel(config: FwConfig | undefined, id: string, t?: TFunction): { name: string; kind: 'rule' | 'ip' | 'attack' | 'unknown'; rule?: FwRule; ip?: IpBlock } {
  if (id === 'attack_mode') return { name: t?.('fire.attackMode') ?? 'Attack mode', kind: 'attack' }
  const builtIn = defaultRuleByLogId(id)
  if (builtIn) return { name: t ? t('fire.namedDefaultRule', { name: defaultRuleName(builtIn, t) }) : `${builtIn.name} (default rule)`, kind: 'rule', rule: asFwRule(builtIn) }
  const rule = config?.rules.find((r) => r.id === id)
  if (rule) return { name: rule.name, kind: 'rule', rule }
  const ip = config?.ips.find((x) => x.id === id)
  if (ip) return { name: t?.('fire.namedIpBlock', { address: ip.ip }) ?? `IP block ${ip.ip}`, kind: 'ip', ip }
  return { name: id, kind: 'unknown' }
}

/** How long until a time in Unix seconds, for attack mode. */
export const untilSeconds = (s: number | null | undefined) => (s ? s * 1000 : null)


/** A compact duration used as an option label and in action summaries. */
export function holdText(duration: string, t: TFunction) {
  const match = /^(\d+)([smhd])$/.exec(duration)
  if (!match) return duration
  const count = Number(match[1])
  const key = match[2] === 'd' ? 'fire.durationDays' : match[2] === 'h' ? 'fire.durationHours' : match[2] === 'm' ? 'fire.durationMinutes' : 'fire.durationSeconds'
  return t(key, { count })
}

/* ── version notes shown in History ─────────────────────────── */

/** Control and sample notes quote names, escaping embedded quotes and backslashes. */
const HISTORY_NAME = String.raw`"(?:[^"\\]|\\[\s\S])*"`
const HISTORY_IP = String.raw`(?:\d{1,3}(?:\.\d{1,3}){3}|[\da-fA-F:.]*:[\da-fA-F:.]+)(?:/\d+)?`
const namedHistoryNote = (prefix: string, suffix = '') => new RegExp(`^${prefix} (?<name>${HISTORY_NAME})${suffix}$`)
const HISTORY_NOTES: readonly (readonly [RegExp, string])[] = [
  [namedHistoryNote('added rule'), 'historyRuleAdded'],
  [namedHistoryNote('changed rule'), 'historyRuleChanged'],
  [namedHistoryNote('removed rule'), 'historyRuleRemoved'],
  [namedHistoryNote('turned on rule'), 'historyRuleEnabled'],
  [namedHistoryNote('turned off rule'), 'historyRuleDisabled'],
  [namedHistoryNote('moved rule', String.raw` to (?<position>\d+)`), 'historyRuleMoved'],
  [namedHistoryNote('added rules', ` and (?<other>${HISTORY_NAME})`), 'historyRulesAdded'],
  [namedHistoryNote('added group'), 'historyGroupAdded'],
  [namedHistoryNote('changed group'), 'historyGroupChanged'],
  [namedHistoryNote('renamed group', ` to (?<other>${HISTORY_NAME})`), 'historyGroupRenamed'],
  [namedHistoryNote('removed group'), 'historyGroupRemoved'],
  [namedHistoryNote('removed group', ', its rule kept'), 'historyGroupRemovedKeepingOne'],
  [namedHistoryNote('removed group', String.raw`, its (?<rules>\d+) rules kept`), 'historyGroupRemovedKeepingRules'],
  [namedHistoryNote('put rule', ` in group (?<group>${HISTORY_NAME})`), 'historyRuleGrouped'],
  [namedHistoryNote('took rule', ` out of group (?<group>${HISTORY_NAME})`), 'historyRuleUngrouped'],
  [namedHistoryNote('rule', ' stays'), 'historyRuleStayed'],
  [namedHistoryNote('rule', ' is in no group'), 'historyRuleHasNoGroup'],
  [new RegExp(`^changed IP block (?<address>${HISTORY_IP})$`), 'historyIpChanged'],
  [new RegExp(`^removed IP block (?<address>${HISTORY_IP})$`), 'historyIpRemoved'],
  [new RegExp(`^added IP blocks (?<addresses>${HISTORY_IP}(?:, ${HISTORY_IP})*(?: and ${HISTORY_IP})?)$`), 'historyIpsAdded'],
  [/^set (?<rules>\d+) rules and (?<ips>\d+) IP blocks?$/, 'historyConfigSet'],
]

const HISTORY_IP_ACTION = new RegExp(`^(?<action>deny|challenge|log|bypass) (?<address>${HISTORY_IP}) on (?<host>[\\w.*:-]+)$`)

/** Translate only known version notes. The stored text and quoted names stay intact. */
export function firewallVersionNote(note: string, t: TFunction, language: string) {
  // A semicolon in a quoted name is part of the name, not a separator.
  const clauses: string[] = []
  let start = 0
  for (const match of note.matchAll(new RegExp(`${HISTORY_NAME}|; `, 'g'))) {
    if (match[0] !== '; ') continue
    clauses.push(note.slice(start, match.index))
    start = match.index + match[0].length
  }
  clauses.push(note.slice(start))
  const translated: string[] = []
  for (const clause of clauses) {
    const ip = HISTORY_IP_ACTION.exec(clause)?.groups
    if (ip) {
      translated.push(t('fire.historyIpAction', { address: ip.address, action: t(IP_ACTIONS[ip.action as IpAction]), host: ip.host === '*' ? t('fire.everyHostLower') : ip.host }))
      continue
    }
    if (clause === 'custom rules on' || clause === 'custom rules off') {
      translated.push(t(clause.endsWith('on') ? 'fire.customRulesTurnedOn' : 'fire.customRulesTurnedOff'))
      continue
    }
    const list = /^list (?<name>.+): (?<addresses>\d+) addresses$/.exec(clause)?.groups
    if (list) {
      translated.push(t('fire.historyListSet', { ...list }))
      continue
    }
    const removedList = /^removed list (?<name>.+)$/.exec(clause)?.groups
    if (removedList) {
      translated.push(t('fire.historyListRemoved', { ...removedList }))
      continue
    }
    let found = false
    for (const [pattern, key] of HISTORY_NOTES) {
      const fields = pattern.exec(clause)?.groups
      if (!fields) continue
      if (key === 'historyConfigSet') {
        translated.push(t('fire.historyConfigSet', {
          rules: t('fire.rulesCount', { count: Number(fields.rules) }),
          ips: t('fire.historyIpCount', { count: Number(fields.ips) }),
        }))
      } else if (key === 'historyIpsAdded') {
        translated.push(t('fire.historyIpsAdded', {
          addresses: new Intl.ListFormat(language).format(fields.addresses.split(/, | and /)),
        }))
      } else {
        const message = key === 'historyGroupRemovedKeepingRules' && fields.rules === '1' ? 'historyGroupRemovedKeepingOne' : key
        translated.push(t(`fire.${message}`, { ...fields }))
      }
      found = true
      break
    }
    // A note supplied by a user or a newer backend can contain arbitrary text.
    if (!found) return note
  }
  return translated.join(' · ')
}
