/*
 * What Storage's pages share: each kind of store's tile and colour, a store's
 * status, the row of sections a store's page has, and code to copy in a few
 * flavours (quickstart).
 */

import { copyText } from '#/lib/clipboard'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { type ComponentType, type ReactNode, useState } from 'react'
import { Check, Copy, Database, Eye, EyeOff, Feather, Folder, SlidersHorizontal, Zap } from 'lucide-react'

import { Segmented } from '#/components/common'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'

/** Files and Edge Config are the install's own; Postgres, Redis and SQLite are databases at providers (databases-view.tsx). */
export type StoreKind = 'files' | 'edge-config' | 'postgres' | 'redis' | 'sqlite'

/** Each kind's name, mark, colour and one line on what it's for. */
export const STORE_KINDS: Record<StoreKind, { label: string; icon: ComponentType<{ className?: string }>; tone: string; labelKey?: string; textKey: string }> = {
  files: { label: 'Files', labelKey: 'storage.kindFiles', icon: Folder, tone: 'oklch(0.64 0.17 248)', textKey: 'storage.kindDescFiles' },
  'edge-config': { label: 'Edge Config', labelKey: 'storage.kindEdgeConfig', icon: SlidersHorizontal, tone: 'oklch(0.68 0.14 168)', textKey: onServer ? 'storage.kindDescEdgeApps' : 'storage.kindDescEdgeFunctions' },
  postgres: { label: 'Postgres', icon: Database, tone: 'oklch(0.64 0.12 212)', textKey: 'storage.kindDescPostgres' },
  redis: { label: 'Redis', icon: Zap, tone: 'oklch(0.74 0.15 118)', textKey: 'storage.kindDescRedis' },
  sqlite: { label: 'SQLite', icon: Feather, tone: 'oklch(0.7 0.1 185)', textKey: 'storage.kindDescSqlite' },
}

export function storeLabel(kind: StoreKind, t: TFunction) {
  const { label, labelKey } = STORE_KINDS[kind]
  return labelKey ? t(labelKey) : label
}

/** A kind's mark on a tile of its colour: never red or amber (error, building), nor violet (the signal). */
export function StoreIcon({ kind, size = 'md', className }: { kind: StoreKind; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const { icon: Icon, tone } = STORE_KINDS[kind]
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center',
        size === 'sm' ? 'size-8 rounded-lg [&_svg]:size-4' : size === 'md' ? 'size-9 rounded-xl [&_svg]:size-[18px]' : 'size-11 rounded-2xl [&_svg]:size-5',
        className,
      )}
      style={{ background: `color-mix(in oklch, ${tone} 22%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in oklch, ${tone} 38%, transparent)`, color: tone }}
    >
      <Icon />
    </span>
  )
}

/** Ready, or paused by spend protection. */
export function StoreStatus({ paused }: { paused?: boolean }) {
  const { t } = useTranslation()
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-sm', paused ? 'text-warning' : 'text-foreground')}>
      <span className={cn('size-2 rounded-full', paused ? 'bg-warning' : 'bg-success')} />
      {paused ? t('storage.paused') : t('status.ready')}
    </span>
  )
}

/** A store page's sections, as tabs under its header. */
export function StoreTabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (id: T) => void }) {
  const { t } = useTranslation()
  return (
    <div role="tablist" aria-label={t('storage.sections')} className="scroll-thin -mx-1 mb-6 flex gap-1 overflow-x-auto border-b px-1">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={t.id === value}
          data-active={t.id === value || undefined}
          onClick={() => onChange(t.id)}
          className={cn(
            'relative -mb-px inline-flex h-10 shrink-0 items-center gap-1.5 rounded-t-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
            'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-signal after:opacity-0 after:transition-opacity',
            'data-[active]:text-foreground data-[active]:after:opacity-100',
          )}
        >
          {t.label}
          {t.count ? <span className="tnum text-xs font-normal text-subtle">{t.count}</span> : null}
        </button>
      ))}
    </div>
  )
}

/** A quickstart step: its number, what to do, and what it takes. */
export function Step({ n, title, done, children }: { n: number; title: ReactNode; done?: boolean; children?: ReactNode }) {
  return (
    <li className="relative flex gap-4 pb-7 last:pb-0">
      <span
        className={cn(
          'tnum z-10 flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold',
          done ? 'border-success/40 bg-success-soft text-success' : 'bg-card text-muted-foreground',
        )}
      >
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <span aria-hidden className="absolute top-7 bottom-0 left-3.5 w-px bg-border [li:last-child>&]:hidden" />
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-sm font-medium">{title}</p>
        {children && <div className="mt-2.5">{children}</div>}
      </div>
    </li>
  )
}

/**
 * Code in a few flavours, one shown at a time, with a copy button. A secret
 * in it is shown as dots until "Show" is pressed; what's copied is the real one.
 */
export function CodeTabs({ tabs, secret, className }: { tabs: { id: string; label: string; code: string }[]; secret?: string; className?: string }) {
  const { t } = useTranslation()
  const [at, setAt] = useState(tabs[0]?.id ?? '')
  const [shown, setShown] = useState(false)
  const [copied, setCopied] = useState(false)
  const tab = tabs.find((t) => t.id === at) ?? tabs[0]
  if (!tab) return null
  const hasSecret = !!secret && tab.code.includes(secret)
  const visible = hasSecret && !shown ? tab.code.split(secret).join('•'.repeat(24)) : tab.code
  return (
    <div className={cn('min-w-0 overflow-hidden rounded-xl border bg-code', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-card px-2 py-1.5">
        <Segmented label={t('common.language')} value={tab.id} onChange={setAt} options={tabs.map((t) => ({ value: t.id, label: t.label }))} className="h-8 border-0 bg-transparent" />
        <div className="flex items-center gap-1">
          {hasSecret && (
            <button
              type="button"
              onClick={() => setShown((s) => !s)}
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {shown ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              {shown ? t('storage.hide') : t('storage.show')}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              copyText(tab.code, t, () => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1200)
              })
            }}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {copied ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
            {copied ? t('storage.copied') : t('storage.copy')}
          </button>
        </div>
      </div>
      <pre className="scroll-thin overflow-x-auto px-4 py-3.5 font-mono text-xs leading-relaxed">{visible}</pre>
    </div>
  )
}

/** One line of a store's details: what it is, and its value to copy. */
export function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b px-5 py-3 last:border-0 sm:flex-row sm:items-center sm:gap-6">
      <span className="w-32 shrink-0 text-xs font-medium text-muted-foreground">{label}</span>
      <span className="min-w-0 text-sm">{children}</span>
    </div>
  )
}
