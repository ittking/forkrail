import { useTranslation } from 'react-i18next'
/*
 * A deployment's routing rules, as its vercel.json wrote them: the redirects,
 * rewrites and headers the router applies before anything reaches the
 * function (crates/common/src/rules). Read from the deployment's record, which
 * keeps the vercel.json it was built with; a framework preset's own routes
 * (an Angular site's fallback to index.html) are named, not listed.
 */

import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'

type Obj = Record<string, unknown>
type Condition = { type?: string; key?: string; value?: unknown }

const KEYS = ['redirects', 'rewrites', 'headers', 'routes', 'cleanUrls', 'trailingSlash'] as const

/** Framework presets that add routes of their own, and what they do (crates/cli/src/framework.rs). */
const PRESETS: Record<string, string> = {
  Angular: "routing.presetIndex",
  'Vue CLI': "routing.presetVue",
  'Create React App': "routing.presetReact",
  Docusaurus: "routing.presetStatic404",
  Gatsby: "routing.presetStatic404",
  Astro: "routing.presetAstro",
}

const obj = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj).filter((x): x is Obj => !!x) : [])
const text = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v))

/** How many rules a vercel.json has, and whether it sets cleanUrls or trailingSlash. */
export function routingCount(config: unknown) {
  const c = obj(config)
  if (!c) return 0
  return list(c.redirects).length + list(c.rewrites).length + list(c.headers).length + list(c.routes).filter((r) => !('handle' in r)).length
}

export function hasRouting(config: unknown, framework?: string) {
  const c = obj(config)
  return (!!c && KEYS.some((k) => k in c)) || (!!framework && framework in PRESETS)
}

/** One condition, in words: `header x-test matches yes|no`, `no cookie session`. */
function condition(c: Condition, missing: boolean, t: TFunction) {
  const types: Record<string, string> = { header: 'routing.header', cookie: 'routing.cookie', host: 'routing.host', query: 'routing.query' }
  const type = c.type && types[c.type] ? t(types[c.type]) : c.type ?? '?'
  const field = c.key && c.type !== 'host' ? t('routing.conditionField', { type, name: c.key }) : type
  if (missing) return c.value == null ? t('routing.conditionMissing', { field }) : t('routing.conditionNotEqual', { field, value: text(c.value) })
  if (c.value == null) return t('routing.conditionHas', { field })
  if (typeof c.value === 'string') return t('routing.conditionMatches', { field, value: c.value })
  const ops = obj(c.value) ?? {}
  const words: Record<string, string> = { eq: '=', neq: '≠', inc: t('routing.isOneOf'), ninc: t('routing.isNoneOf'), pre: t('routing.startsWith'), suf: t('routing.endsWith'), re: t('routing.matches'), gt: '>', gte: '≥', lt: '<', lte: '≤' }
  return Object.entries(ops)
    .map(([op, v]) => t('routing.conditionOperation', { field, operator: words[op] ?? op, value: Array.isArray(v) ? v.join(', ') : text(v) }))
    .join(t('routing.conditionAnd'))
}

function when(r: Obj, t: TFunction): string {
  const parts = [...list(r.has).map((c) => condition(c as Condition, false, t)), ...list(r.missing).map((c) => condition(c as Condition, true, t))]
  if (Array.isArray(r.methods)) parts.unshift((r.methods as string[]).join(', '))
  return parts.join(t('routing.conditionSeparator'))
}

function redirectStatus(r: Obj) {
  if (typeof r.statusCode === 'number') return String(r.statusCode)
  return r.permanent === false ? '307' : '308'
}

const Mono = ({ children, muted }: { children: ReactNode; muted?: boolean }) => <span className={muted ? 'font-mono text-xs break-all text-muted-foreground' : 'font-mono text-xs break-all'}>{children}</span>

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-sm">
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            {head.map((h, i) => (
              <th key={h} className={i === 0 ? 'py-2 pr-3 pl-5 font-medium' : 'px-3 py-2 font-medium'}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr key={i} className="border-b align-top last:border-0">
              {cells.map((c, j) => (
                <td key={j} className={j === 0 ? 'py-2 pr-3 pl-5' : 'px-3 py-2'}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <div className="border-t first:border-t-0">
      <p className="px-5 pt-3.5 pb-1 text-xs font-medium text-muted-foreground">
        {title} <span className="tnum">· {count}</span>
      </p>
      {children}
    </div>
  )
}

export function RoutingView({ config, framework }: { config: unknown; framework?: string }) {
  const { t } = useTranslation()
  const c = obj(config) ?? {}
  const redirects = list(c.redirects)
  const rewrites = list(c.rewrites)
  const headers = list(c.headers)
  const routes = list(c.routes)
  const flags: { flag: string; hint: string }[] = []
  if (c.cleanUrls === true) flags.push({ flag: 'cleanUrls', hint: t('routing.cleanUrlsHint') })
  if (c.trailingSlash === true) flags.push({ flag: 'trailingSlash', hint: t('routing.appendSlashHint') })
  if (c.trailingSlash === false) flags.push({ flag: 'trailingSlash', hint: t('routing.removeSlashHint') })
  const preset = framework ? PRESETS[framework] : undefined
  return (
    <div>
      {(flags.length > 0 || preset) && (
        <ul className="flex flex-col gap-1.5 px-5 py-3.5 text-sm">
          {flags.map((f) => (
            <li key={f.flag}>
              <Mono>{f.flag}</Mono>
              <span className="text-muted-foreground"> · {f.hint}</span>
            </li>
          ))}
          {preset && (
            <li>
              <span className="font-medium">{t('routing.frameworkRoutes', { framework })}</span>
              <span className="text-muted-foreground">: {t(preset)}</span>
            </li>
          )}
        </ul>
      )}
      {redirects.length > 0 && (
        <Group title={t('nav.redirects')} count={redirects.length}>
          <Table
            head={[t('routing.source'), t('routing.destination'), t('routing.status'), t('routing.when')]}
            rows={redirects.map((r) => [<Mono>{text(r.source)}</Mono>, <Mono>{text(r.destination)}</Mono>, <span className="tnum">{redirectStatus(r)}</span>, <span className="text-xs text-muted-foreground">{when(r, t) || t('routing.always')}</span>])}
          />
        </Group>
      )}
      {rewrites.length > 0 && (
        <Group title={t('routing.rewrites')} count={rewrites.length}>
          <Table
            head={[t('routing.source'), t('routing.destination'), t('routing.when')]}
            rows={rewrites.map((r) => [
              <Mono>{text(r.source)}</Mono>,
              <span>
                <Mono>{text(r.destination)}</Mono>
                {typeof r.statusCode === 'number' && <span className="ml-2 text-xs text-muted-foreground">{t('routing.withStatus', { status: r.statusCode })}</span>}
              </span>,
              <span className="text-xs text-muted-foreground">{when(r, t) || t('routing.whenNoFile')}</span>,
            ])}
          />
        </Group>
      )}
      {headers.length > 0 && (
        <Group title={t('routing.headers')} count={headers.length}>
          <Table
            head={[t('routing.source'), t('routing.sets'), t('routing.when')]}
            rows={headers.map((r) => [
              <Mono>{text(r.source)}</Mono>,
              <span className="flex flex-col gap-0.5">
                {list(r.headers).map((h, i) => (
                  <Mono key={i}>
                    {text(h.key)}: <span className="text-muted-foreground">{text(h.value)}</span>
                  </Mono>
                ))}
              </span>,
              <span className="text-xs text-muted-foreground">{when(r, t) || t('routing.always')}</span>,
            ])}
          />
        </Group>
      )}
      {routes.length > 0 && (
        <Group title={t('routing.routes')} count={routes.filter((r) => !('handle' in r)).length}>
          <Table
            head={[t('routing.match'), t('routing.effect'), t('routing.when')]}
            rows={routes.map((r) =>
              'handle' in r
                ? [<span className="text-xs font-medium text-muted-foreground">{t('routing.phaseHandle', { phase: text(r.handle) })}</span>, '', '']
                : [
                    <Mono>{text(r.src ?? r.source)}</Mono>,
                    <span className="flex flex-col gap-0.5">
                      {(r.dest ?? r.destination) != null && <Mono>→ {text(r.dest ?? r.destination)}</Mono>}
                      {(r.status ?? r.statusCode) != null && <span className="text-xs">{t('routing.actualStatus', { status: text(r.status ?? r.statusCode) })}</span>}
                      {Object.entries(obj(r.headers) ?? {}).map(([k, v]) => (
                        <Mono key={k}>
                          {k}: <span className="text-muted-foreground">{text(v)}</span>
                        </Mono>
                      ))}
                      {r.continue === true && <span className="text-xs text-muted-foreground">{t('routing.continues')}</span>}
                      {r.check === true && <span className="text-xs text-muted-foreground">{t('routing.ifExists')}</span>}
                    </span>,
                    <span className="text-xs text-muted-foreground">{when(r, t)}</span>,
                  ],
            )}
          />
        </Group>
      )}
    </div>
  )
}
