/*
 * The Firewall section's lists of values (addresses, paths, user agents,
 * rules…): each row the value, cut to fit with the whole of it on hover, how
 * many of its requests were blocked, its trend over the window and its count.
 * Traffic's lists, the panel a value opens in, and the Overview share them.
 */

import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'

import { ACTION_META, type FwConfig, type Dimension, STOPPED, TRAFFIC_ACTIONS, type TopRow, type TrafficAction, ruleLabel } from '#/lib/firewall'
import { compactFor, countryName, flag, num } from '#/lib/format'
import { cn } from '#/lib/utils'
import { Sparkline } from './charts'
import { Tag } from './common'
import { Bone } from './skeletons'

/**
 * What a value says: an address in mono, a country by its name and flag, a
 * network by its number and name, a rule by its name. Cut to one line, or
 * whole (`wrap`) where there's room for it, as a panel's title.
 */
export function ValueLabel({ dim, row, config, wrap }: { dim: Dimension; row: Pick<TopRow, 'value' | 'label'>; config?: FwConfig; wrap?: boolean }) {
  const { t, i18n } = useTranslation()
  const v = row.value
  const fit = wrap ? 'break-all' : 'truncate'
  switch (dim) {
    case 'country':
      return (
        <span className="flex min-w-0 items-center gap-2">
          <span aria-hidden className="shrink-0">
            {flag(v)}
          </span>
          <span className={fit}>{firewallCountryName(v, i18n.language, t)}</span>
          <span className="shrink-0 font-mono text-xs text-subtle">{v || '–'}</span>
        </span>
      )
    case 'asn':
      return (
        <span className={cn('flex min-w-0 gap-2', wrap ? 'flex-wrap items-baseline' : 'items-baseline')}>
          <span className="shrink-0 font-mono text-[0.92em]">AS{v}</span>
          <span className={cn(fit, 'text-muted-foreground')}>{row.label}</span>
        </span>
      )
    case 'rule': {
      const l = ruleLabel(config, v, t)
      return (
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn(fit, (l.kind === 'unknown' || l.ip) && 'font-mono text-[0.92em]')}>{l.ip ? l.ip.ip : l.name}</span>
          {l.kind === 'ip' && <Tag className="h-5 px-1.5 text-2xs">{t('fire.ipBlock')}</Tag>}
        </span>
      )
    }
    case 'agent':
      return <span className={cn('block', fit)}>{v || <span className="text-subtle">{t('fire.noUserAgent')}</span>}</span>
    default:
      return <span className={cn('block font-mono text-[0.92em]', fit)}>{v || <span className="font-sans text-subtle">{t('fire.none')}</span>}</span>
  }
}

/** A value as plain text, for names, titles and toasts. */
export function valueText(dim: Dimension, row: Pick<TopRow, 'value' | 'label'>, config: FwConfig | undefined, t: TFunction, language: string) {
  switch (dim) {
    case 'country':
      return firewallCountryName(row.value, language, t)
    case 'asn':
      return `AS${row.value}${row.label ? ` ${row.label}` : ''}`
    case 'rule':
      return ruleLabel(config, row.value, t).name
    case 'agent':
      return row.value.length > 40 ? `${row.value.slice(0, 40)}…` : row.value
    default:
      return row.value
  }
}

/** How many of a value's requests the firewall kept from the deployment. */
export const blockedOf = (r: Pick<TopRow, 'actions'>) => STOPPED.reduce((a, x) => a + r.actions[x], 0)

/** The actions a value's requests got, in words. */
export const mixText = (r: Pick<TopRow, 'actions'>, t: TFunction) =>
  TRAFFIC_ACTIONS.filter((a) => r.actions[a] > 0)
    .map((a) => t('fire.actionCount', { action: t(ACTION_META[a].label), count: num(r.actions[a]) }))
    .join(t('fire.listSeparator'))

/**
 * A list of values, busiest first. A row opens the value (`onOpen`); `menu`
 * puts its actions at the end. `blocked` shows how many of each value's
 * requests were blocked, when the list counts every request.
 */
export function TopRows({
  dim,
  rows,
  config,
  onOpen,
  menu,
  extra,
  blocked = true,
  spark = true,
  tone = 'var(--series)',
  className,
}: {
  dim: Dimension
  rows: TopRow[]
  config?: FwConfig
  onOpen?: (value: string) => void
  menu?: (row: TopRow) => ReactNode
  /** Beside the count: what a rule does, say. */
  extra?: (row: TopRow) => ReactNode
  /** Each row's trend line, where there's room for it. */
  spark?: boolean
  blocked?: boolean
  tone?: string
  className?: string
}) {
  const { t, i18n } = useTranslation()
  const compact = (value: number) => compactFor(value, i18n.language)
  return (
    <ul className={cn('px-2 py-1.5', className)}>
      {rows.map((r) => {
        const stopped = blocked && dim !== 'rule' ? blockedOf(r) : 0
        const title = `${dim === 'agent' ? r.value : valueText(dim, r, config, t, i18n.language)}\n${mixText(r, t)}`
        const body = (
          <>
            <span className="min-w-0 flex-1 text-foreground">
              <ValueLabel dim={dim} row={r} config={config} />
            </span>
            {dim === 'rule' ? (
              <RuleDoes config={config} id={r.value} />
            ) : (
              stopped > 0 && (
                <span className="tnum inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <span aria-hidden className="size-1.5 rounded-full bg-error" />
                  {compact(stopped)}
                  <span className="hidden sm:inline">{t('fire.blockedLower')}</span>
                </span>
              )
            )}
            {extra?.(r)}
            {spark && r.spark && <Sparkline values={r.spark} color={tone} className="hidden h-6 w-16 shrink-0 sm:block" label={t('fire.overTime', { name: valueText(dim, r, config, t, i18n.language) })} />}
            <span className="tnum w-12 shrink-0 text-right font-medium text-foreground">{compact(r.requests)}</span>
          </>
        )
        const rowClass = 'flex h-10 min-w-0 flex-1 items-center gap-3 rounded-lg pr-1 pl-3 text-left text-sm'
        return (
          <li key={r.value} className={cn('group flex min-w-0 items-center rounded-lg transition-colors', onOpen && 'hover:bg-muted/60')}>
            {onOpen ? (
              <button type="button" className={cn(rowClass, 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50')} onClick={() => onOpen(r.value)} title={title}>
                {body}
              </button>
            ) : (
              <div className={rowClass} title={title}>
                {body}
              </div>
            )}
            {menu?.(r)}
          </li>
        )
      })}
    </ul>
  )
}

export function TopRowsSkeleton({ rows = 6 }: { rows?: number }) {
  const { t } = useTranslation()
  return (
    <ul className="px-2 py-1.5" aria-busy="true" aria-label={t('fire.loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex h-10 items-center gap-3 px-3">
          <Bone className={i % 2 ? 'w-1/3' : 'w-1/2'} />
          <Bone className="ml-auto h-4 w-16" />
          <Bone className="w-10" />
        </li>
      ))}
    </ul>
  )
}

/** What a rule or IP block does, as a lamp and a word ("Deny", "Rate limit"). */
export function RuleDoes({ config, id }: { config?: FwConfig; id: string }) {
  const { t } = useTranslation()
  const l = ruleLabel(config, id, t)
  const action: TrafficAction | null = l.kind === 'attack' ? 'challenge' : l.rule ? l.rule.action.mitigate.action : l.ip ? l.ip.action : null
  if (!action) return null
  return (
    <span className="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
      <Lamp action={action} />
      {t(ACTION_META[action].short)}
    </span>
  )
}

function Lamp({ action }: { action: TrafficAction }) {
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ background: ACTION_META[action].color }} />
}


export function firewallCountryName(code: string, language: string, t: TFunction) {
  if (language !== 'zh-CN') return countryName(code)
  if (!/^[A-Za-z]{2}$/.test(code) || code.toUpperCase() === 'ZZ') return t('fire.unknownCountry')
  return new Intl.DisplayNames(language, { type: 'region', fallback: 'none' }).of(code.toUpperCase()) ?? code
}
