import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useState, type ComponentType, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  Cpu,
  Database,
  Gauge,
  HardDrive,
  Inbox,
  Info,
  MapPin,
  MemoryStick,
  Network,
  Plus,
  Server,
  Sparkles,
  Zap,
} from 'lucide-react'

import { Meter, Panel, Soon, Tag } from '#/components/common'
import { IconTile, metricRegion, regionTones } from '#/components/infra-traffic'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Textarea } from '#/components/ui/textarea'
import { MONTH_HOURS, type Room, machineRole, room } from '#/lib/capacity'
import type { Infrastructure, Machine, MachineSize } from '#/lib/data/types'
import { num, usd } from '#/lib/format'
import { cn } from '#/lib/utils'

/*
 * The Infrastructure page's Capacity tab: how much room each part has, and
 * the changes that would give it more (a bigger machine, a bigger disk, a
 * higher AWS limit, another region). The figures are the install's own; the
 * changes aren't wired to AWS yet, so each opens a dialog that says what it
 * would do and cost, with its button off.
 */

const GB = 1024 ** 3
const monthly = (hourly: number | null) => (hourly == null ? null : hourly * MONTH_HOURS)
const money = (n: number | null, t: TFunction) => (n == null ? t('metrics.priceUnknown') : usd(n))

function roleLabel(role: string, t: TFunction) {
  switch (role) {
    case 'Router': return t('metrics.router')
    case 'Analytics box': return t('metrics.analyticsBox')
    case 'Test router': return t('metrics.testRouter')
    case 'Machine': return t('metrics.machine')
    default: return role
  }
}

function sizeLabel(size: MachineSize, t: TFunction) {
  const cores = size.vcpu === 1 ? t('metrics.oneCore', { count: size.vcpu }) : t('metrics.cores', { count: size.vcpu })
  return t('metrics.sizeResources', { cores, memory: size.memGb })
}

function roomLabel(r: Room, t: TFunction) {
  return r.tone === 'success' ? t('metrics.roomPlenty') : r.tone === 'warning' ? t('metrics.roomBusy') : t('metrics.roomNearLimit')
}

type Change =
  | { kind: 'size'; machine: Machine; to?: string }
  | { kind: 'disk'; machine: Machine }
  | { kind: 'limit'; limit: Limit }
  | { kind: 'region'; region?: string }

export function CapacityTab({ infra }: { infra: Infrastructure }) {
  const { t } = useTranslation()
  const [change, setChange] = useState<Change | null>(null)
  const limits = accountLimits(infra, t)
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start gap-3 rounded-2xl border border-signal-line bg-signal-soft px-4 py-3.5">
        <Sparkles className="mt-0.5 size-4 shrink-0 text-signal-ink" />
        <div className="min-w-0 text-sm">
          <p className="font-medium text-foreground">{t('metrics.capacityPreview')}</p>
          <p className="mt-0.5 text-muted-foreground">
            {t('metrics.capacityPreviewDesc')}
          </p>
        </div>
      </div>

      <Glance infra={infra} />

      <section>
        <SectionHead icon={Server} tone="var(--series)" title={t('metrics.machines')} about={t('metrics.machinesDesc')} />
        <div className="flex flex-col gap-4">
          {machineOrder(infra).map((m) => (
            <MachineCard key={m.id} m={m} infra={infra} onChange={setChange} />
          ))}
          {!infra.machines?.length && <p className="text-sm text-muted-foreground">{t('metrics.machinesUnavailable')}</p>}
        </div>
      </section>

      <section>
        <SectionHead icon={Gauge} tone="var(--warning)" title={t('metrics.awsLimits')} about={t('metrics.limitsDesc')} />
        <LimitsTable limits={limits} onAsk={(limit) => setChange({ kind: 'limit', limit })} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section>
          <SectionHead icon={MapPin} tone="var(--tint-teal)" title={t('metrics.regions')} about={t('metrics.regionsDesc')} />
          <Regions infra={infra} onAdd={(region) => setChange({ kind: 'region', region })} />
        </section>
        <section>
          <SectionHead icon={Inbox} tone="var(--tint-rose)" title={t('metrics.awsRequests')} about={t('metrics.awsRequestsDesc')} />
          <Panel className="flex flex-col items-center justify-center px-6 py-10 text-center">
            <IconTile icon={Inbox} tone="var(--tint-rose)" size="lg" />
            <p className="mt-3 text-sm font-medium text-foreground">{t('metrics.awsNoRequests')}</p>
            <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">{t('metrics.awsRequestsEmpty')}</p>
          </Panel>
        </section>
      </div>

      <ChangeDialog change={change} infra={infra} onClose={() => setChange(null)} />
    </div>
  )
}

/** Routers first, in the page's region order (home first), then the analytics box and anything else. */
function machineOrder(infra: Infrastructure) {
  const regions = infra.routers.map((r) => r.region as string)
  const rank = (m: Machine) => (machineRole(m.name) === 'Router' ? 0 : machineRole(m.name) === 'Analytics box' ? 1 : 2) * 100 + Math.max(0, regions.indexOf(m.region))
  return [...(infra.machines ?? [])].sort((a, b) => rank(a) - rank(b))
}

function SectionHead({ icon, tone, title, about }: { icon: ComponentType<{ className?: string }>; tone: string; title: string; about: string }) {
  return (
    <div className="mb-3 flex items-start gap-3">
      <IconTile icon={icon} tone={tone} />
      <div className="min-w-0">
        <h2 className="title">{title}</h2>
        <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">{about}</p>
      </div>
    </div>
  )
}

/* ── at a glance ─────────────────────────────────────────────── */

function Glance({ infra }: { infra: Infrastructure }) {
  const { t } = useTranslation()
  const items: { icon: ComponentType<{ className?: string }>; tone: string; title: string; unit: string; used: number; limit: number; detail: string; advice: (r: Room) => string }[] = []
  for (const r of infra.routers) {
    const peak = Math.max(r.cpuPct, ...r.series.map((s) => s.cpu))
    items.push({
      icon: Cpu,
      tone: 'var(--series)',
      title: t('metrics.regionRouter', { region: metricRegion(r.region, t) }),
      unit: peak > r.memPct ? t('usage.cpu') : t('usage.memory'),
      used: Math.max(peak, r.memPct),
      limit: 100,
      detail: t('metrics.busiestHour', { cpu: Math.round(peak), memory: Math.round(r.memPct) }),
      advice: (x) => (x.tone === 'success' ? t('metrics.noChangeNeeded') : x.tone === 'warning' ? t('metrics.watchCapacity') : t('metrics.increaseSize')),
    })
  }
  for (const l of infra.lambda)
    items.push({
      icon: Zap,
      tone: 'var(--warning)',
      title: t('metrics.regionFunctions', { region: metricRegion(l.region, t) }),
      unit: t('metrics.used'),
      used: l.concurrencyPeak24h,
      limit: l.limit,
      detail: t('metrics.concurrencyPeak', { peak: num(l.concurrencyPeak24h), limit: num(l.limit) }),
      advice: (x) => (x.tone === 'success' ? t('metrics.noChangeNeeded') : t('metrics.requestLimitSoon')),
    })
  if (infra.analytics.ok)
    items.push({
      icon: HardDrive,
      tone: 'var(--success)',
      title: t('metrics.analyticsDisk'),
      unit: t('metrics.diskFilled'),
      used: infra.analytics.diskUsedGb,
      limit: infra.analytics.diskGb,
      detail: t('metrics.diskGbUsed', { used: infra.analytics.diskUsedGb.toFixed(1), total: infra.analytics.diskGb.toFixed(0) }),
      advice: (x) => (x.tone === 'success' ? t('metrics.noChangeNeeded') : t('metrics.expandDiskAdvice')),
    })
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      {items.map((x) => {
        const r = room(x.used, x.limit)
        return (
          <div key={x.title} className="flex flex-col rounded-2xl bg-card p-4 shadow-card">
            <div className="flex items-center gap-2.5">
              <IconTile icon={x.icon} tone={x.tone} size="sm" />
              <span className="min-w-0 text-sm leading-snug font-medium text-foreground">{x.title}</span>
            </div>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span className="display text-2xl leading-none text-foreground">{Math.round((x.used / Math.max(1e-9, x.limit)) * 100)}%</span>
              <span className="text-xs whitespace-nowrap text-muted-foreground">{x.unit}</span>
              <Tag tone={r.tone} className="ml-auto">
                {roomLabel(r, t)}
              </Tag>
            </div>
            <Meter value={x.used} max={x.limit} tone={r.tone} className="mt-2.5" />
            <p className="mt-2 text-xs text-muted-foreground">{x.detail}</p>
            <p className="mt-auto pt-2 text-xs text-foreground/80">{x.advice(r)}</p>
          </div>
        )
      })}
    </div>
  )
}

/* ── machines ────────────────────────────────────────────────── */

function MachineCard({ m, infra, onChange }: { m: Machine; infra: Infrastructure; onChange: (c: Change) => void }) {
  const { t } = useTranslation()
  const role = machineRole(m.name)
  const router = role === 'Router' ? infra.routers.find((r) => r.instance === m.id) : undefined
  const analytics = role === 'Analytics box'
  const tone = analytics ? 'var(--success)' : (regionTones(infra)[m.region] ?? 'var(--series)')
  const current = m.sizes.find((s) => s.type === m.type)
  const cost = monthly(m.hourly)
  const peak = router ? Math.max(router.cpuPct, ...router.series.map((s) => s.cpu)) : null
  return (
    <Panel className="overflow-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="flex flex-col border-b lg:border-r lg:border-b-0" style={{ background: `linear-gradient(135deg, color-mix(in oklch, ${tone} 9%, transparent), transparent 65%)` }}>
          <div className="flex items-start gap-3 px-5 pt-4">
            <IconTile icon={analytics ? Database : Server} tone={tone} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-foreground">
                {roleLabel(role, t)} · {metricRegion(m.region, t)}
              </p>
              <p className="truncate font-mono text-2xs text-muted-foreground">
                {m.type} · {m.id}
              </p>
            </div>
            <div className="text-right">
              <p className="display text-xl leading-none text-foreground">{cost == null ? '—' : usd(cost)}</p>
              <p className="mt-1 text-2xs text-muted-foreground">{t('metrics.perMonth')}</p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 px-5 py-4">
            <Fact icon={Cpu} label={t('usage.cpu')} value={current ? (current.vcpu === 1 ? t('metrics.oneCore', { count: current.vcpu }) : t('metrics.cores', { count: current.vcpu })) : m.type} sub={peak != null ? t('metrics.peakPercent', { percent: Math.round(peak) }) : undefined} />
            <Fact icon={MemoryStick} label={t('usage.memory')} value={current ? `${current.memGb} GB` : '—'} sub={router ? t('metrics.percentUsed', { percent: Math.round(router.memPct) }) : undefined} />
            <Fact
              icon={HardDrive}
              label={t('usage.disk')}
              value={m.diskGb != null ? `${m.diskGb} GB` : '—'}
              sub={analytics && infra.analytics.ok ? t('metrics.percentUsed', { percent: Math.round((infra.analytics.diskUsedGb / Math.max(1, infra.analytics.diskGb)) * 100) }) : router?.diskPct != null ? t('metrics.percentUsed', { percent: Math.round(router.diskPct) }) : undefined}
            />
          </div>
        </div>
        <div className="flex flex-col px-5 pt-4">
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t('metrics.sizeOptions')}</p>
          {m.sizes.length ? (
            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
              {m.sizes.map((s) => (
                <SizeStep key={s.type} s={s} current={s.type === m.type} tone={tone} onPick={() => onChange({ kind: 'size', machine: m, to: s.type })} />
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{t('metrics.noOtherSizePrices', { type: m.type })}</p>
          )}
          <div className="mt-auto flex flex-wrap gap-2 py-3.5">
            <Button variant="outline" size="sm" onClick={() => onChange({ kind: 'size', machine: m })} disabled={!m.sizes.length}>
              {t('metrics.changeSize')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onChange({ kind: 'disk', machine: m })}>
              <Plus />
              {t('metrics.diskSpace')}
            </Button>
          </div>
        </div>
      </div>
    </Panel>
  )
}

function Fact({ icon: Icon, label, value, sub }: { icon: ComponentType<{ className?: string }>; label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
        <Icon className="size-3.5" />
        {label}
      </p>
      <p className="tnum mt-1 truncate text-sm font-semibold text-foreground">{value}</p>
      {sub && <p className="tnum truncate text-2xs text-muted-foreground">{sub}</p>}
    </div>
  )
}

function SizeStep({ s, current, tone, onPick }: { s: MachineSize; current: boolean; tone: string; onPick: () => void }) {
  const { t } = useTranslation()
  const cost = monthly(s.hourly)
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={current}
      className={cn(
        'flex min-w-0 flex-col rounded-xl border px-2.5 py-2 text-left transition-colors',
        current ? 'cursor-default' : 'hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
      )}
      style={current ? { borderColor: tone, background: `color-mix(in oklch, ${tone} 10%, transparent)` } : undefined}
    >
      <span className="flex items-center gap-1 text-2xs font-semibold" style={current ? { color: tone } : undefined}>
        {current && <Check className="size-3" />}
        {current ? t('metrics.current') : s.type.split('.')[1]}
      </span>
      <span className="mt-1 text-2xs text-foreground">{s.vcpu === 1 ? t('metrics.oneCore', { count: s.vcpu }) : t('metrics.cores', { count: s.vcpu })}</span>
      <span className="text-2xs text-foreground">{s.memGb} GB</span>
      <span className="tnum mt-1 truncate text-2xs text-muted-foreground">{cost == null ? '—' : t('usage.monthly', { amount: usd(cost) })}</span>
    </button>
  )
}

/* ── limits ──────────────────────────────────────────────────── */

type Limit = {
  key: string
  name: string
  about: string
  region: string
  used: number
  /** What AWS allows; `known` false when it's AWS's usual figure, not one read from this account. */
  allowed: number | null
  known: boolean
  format: (n: number) => string
  /** Values to ask for. */
  ask: number[]
  /** How asking goes, when it isn't through Service Quotas. */
  steps?: string[]
  /** A limit with no use to measure against it: what it is, in words, instead of a meter. */
  fixed?: { text: string; tag: string; detail: string }
  icon: ComponentType<{ className?: string }>
  tone: string
}

function accountLimits(infra: Infrastructure, t: TFunction): Limit[] {
  const out: Limit[] = []
  const gb = (n: number) => `${(n / GB).toFixed(n < 10 * GB ? 1 : 0)} GB`
  for (const l of infra.lambda) {
    out.push({
      key: `concurrency:${l.region}`,
      name: t('metrics.limitConcurrent'),
      about: t('metrics.limitConcurrentDesc'),
      region: l.region,
      used: l.concurrencyPeak24h,
      allowed: l.limit,
      known: true,
      format: num,
      ask: [1_000, 2_000, 5_000, 10_000].filter((n) => n > l.limit),
      icon: Zap,
      tone: 'var(--warning)',
    })
    if (l.codeLimitBytes)
      out.push({
        key: `code:${l.region}`,
        name: t('metrics.limitCode'),
        about: t('metrics.limitCodeDesc'),
        region: l.region,
        used: l.codeBytes ?? 0,
        allowed: l.codeLimitBytes,
        known: true,
        format: gb,
        ask: [150, 300, 500, 1_000].map((n) => n * GB).filter((n) => n > l.codeLimitBytes!),
        icon: Database,
        tone: 'var(--tint-blue)',
      })
    if (l.memoryLimitMb)
      out.push({
        key: `memory:${l.region}`,
        name: t('metrics.limitMemory'),
        about: t('metrics.limitMemoryDesc'),
        region: l.region,
        used: l.memoryLimitMb,
        allowed: l.memoryLimitMb,
        known: true,
        fixed: { text: t('metrics.limitMemoryEach', { memory: num(l.memoryLimitMb) }), tag: t('metrics.limitNewAccount'), detail: t('metrics.limitLambdaMax') },
        format: (n) => `${num(n)} MB`,
        ask: [3_008, 10_240].filter((n) => n > l.memoryLimitMb!),
        steps: [t('metrics.limitMemoryCase'), t('metrics.limitMemoryReply'), t('metrics.limitMemoryNext')],
        icon: MemoryStick,
        tone: 'var(--tint-teal)',
      })
  }
  const byRegion = new Map<string, Machine[]>()
  for (const m of infra.machines ?? []) byRegion.set(m.region, [...(byRegion.get(m.region) ?? []), m])
  for (const [region, ms] of byRegion) {
    out.push({
      key: `eip:${region}`,
      name: t('metrics.limitPublicIps'),
      about: t('metrics.limitPublicIpsDesc'),
      region,
      used: ms.length,
      allowed: 5,
      known: false,
      format: num,
      ask: [10, 20],
      icon: Network,
      tone: 'var(--tint-teal)',
    })
    out.push({
      key: `vcpu:${region}`,
      name: t('metrics.limitCores'),
      about: t('metrics.limitCoresDesc'),
      region,
      used: ms.reduce((a, m) => a + (m.sizes.find((s) => s.type === m.type)?.vcpu ?? 2), 0),
      allowed: null,
      known: false,
      format: num,
      ask: [32, 64, 128],
      icon: Cpu,
      tone: 'var(--series)',
    })
  }
  return out
}

function LimitsTable({ limits, onAsk }: { limits: Limit[]; onAsk: (l: Limit) => void }) {
  const { t } = useTranslation()
  // One row a limit, its regions inside it.
  const groups = [...new Set(limits.map((l) => l.name))].map((name) => limits.filter((l) => l.name === name))
  return (
    <Panel className="overflow-hidden">
      <ul className="divide-y divide-border/60">
        {groups.map((g) => {
          const first = g[0]
          return (
            <li key={first.name} className="grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div className="flex min-w-0 items-start gap-3">
                <IconTile icon={first.icon} tone={first.tone} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground">{first.name}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">{first.about}</p>
                </div>
              </div>
              <div className="flex flex-col gap-3">
                {g.map((l) => {
                  const r = l.allowed != null && !l.fixed ? room(l.used, l.allowed) : null
                  return (
                    <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto]">
                      <div className="min-w-0">
                        <p className="truncate text-sm text-foreground">{metricRegion(l.region, t)}</p>
                        <p className="font-mono text-2xs text-subtle">{l.region}</p>
                      </div>
                      {l.fixed ? (
                        <div className="order-3 col-span-2 min-w-0 sm:order-none sm:col-span-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                            <span className="tnum text-foreground">{l.fixed.text}</span>
                            <Tag tone="warning">{l.fixed.tag}</Tag>
                          </div>
                          <p className="mt-1 text-2xs text-subtle">{l.fixed.detail}</p>
                        </div>
                      ) : (
                      <div className="order-3 col-span-2 min-w-0 sm:order-none sm:col-span-1">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
                          <span className="tnum text-foreground">
                            {l.allowed == null ? t('metrics.limitInUse', { amount: l.format(l.used) }) : t('usage.used', { used: l.format(l.used), total: l.format(l.allowed) })}
                          </span>
                          {r && <Tag tone={r.tone}>{roomLabel(r, t)}</Tag>}
                        </div>
                        {l.allowed != null && <Meter value={l.used} max={l.allowed} tone={r?.tone ?? 'chart'} className="mt-1.5" />}
                        {!l.known && <p className="mt-1 text-2xs text-subtle">{l.allowed == null ? t('metrics.limitUnread') : t('metrics.limitAssumed')}</p>}
                      </div>
                      )}
                      <Button variant="outline" size="sm" onClick={() => onAsk(l)}>
                        {t('metrics.askMore')}
                      </Button>
                    </div>
                  )
                })}
              </div>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

/* ── regions ─────────────────────────────────────────────────── */

function Regions({ infra, onAdd }: { infra: Infrastructure; onAdd: (region?: string) => void }) {
  const { t } = useTranslation()
  const tones = regionTones(infra)
  const running = infra.routers.map((r) => r.region as string)
  const options = (infra.regionOptions ?? []).filter((o) => !running.includes(o.region))
  return (
    <Panel>
      <div className="flex flex-wrap gap-2 border-b px-5 py-4">
        {running.map((r) => (
          <span key={r} className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm" style={{ borderColor: `color-mix(in oklch, ${tones[r]} 45%, var(--border))`, background: `color-mix(in oklch, ${tones[r]} 9%, transparent)` }}>
            <span className="dot" style={{ color: tones[r] }} />
            <span className="text-foreground">{metricRegion(r, t)}</span>
            <span className="font-mono text-2xs text-muted-foreground">{r}</span>
          </span>
        ))}
      </div>
      <ul className="grid gap-1 p-3 sm:grid-cols-2">
        {options.map((o) => (
          <li key={o.region}>
            <button type="button" onClick={() => onAdd(o.region)} className="group flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-muted/60">
              <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:text-foreground">
                <MapPin className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-foreground">{metricRegion(o.region, t)}</span>
                <span className="block font-mono text-2xs text-subtle">{o.region}</span>
              </span>
              <span className="tnum text-xs text-muted-foreground">+{t('usage.monthly', { amount: money(monthly(o.hourly), t) })}</span>
              <Plus className="size-4 text-subtle group-hover:text-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

/* ── the dialogs ─────────────────────────────────────────────── */

function ChangeDialog({ change, infra, onClose }: { change: Change | null; infra: Infrastructure; onClose: () => void }) {
  return (
    <Dialog open={change != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {change?.kind === 'size' && <SizeChange key={change.machine.id} m={change.machine} to={change.to} infra={infra} onClose={onClose} />}
        {change?.kind === 'disk' && <DiskChange key={change.machine.id} m={change.machine} onClose={onClose} />}
        {change?.kind === 'limit' && <LimitChange key={change.limit.key} l={change.limit} onClose={onClose} />}
        {change?.kind === 'region' && <RegionChange key={change.region ?? ''} region={change.region} infra={infra} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function Steps({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="flex flex-col gap-2.5">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-3 text-sm">
          <span className="tnum flex size-6 shrink-0 items-center justify-center rounded-full bg-signal-soft text-2xs font-semibold text-signal-ink">{i + 1}</span>
          <span className="pt-0.5 text-foreground/90">{s}</span>
        </li>
      ))}
    </ol>
  )
}

function CostLine({ from, to }: { from: number | null; to: number | null }) {
  const { t } = useTranslation()
  const diff = from != null && to != null ? to - from : null
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 px-4 py-3">
      <div>
        <p className="text-2xs text-muted-foreground">{t('metrics.perMonth')}</p>
        <p className="tnum text-sm text-foreground">
          {money(from, t)} → <span className="font-semibold">{money(to, t)}</span>
        </p>
      </div>
      {diff != null && <Tag tone={diff > 0 ? 'warning' : 'success'}>{t('usage.monthly', { amount: diff > 0 ? `+${usd(diff)}` : `−${usd(-diff)}` })}</Tag>}
    </div>
  )
}

function NotYet({ onClose, label }: { onClose: () => void; label: string }) {
  const { t } = useTranslation()
  return (
    <DialogFooter className="mt-2">
      <Button type="button" variant="outline" onClick={onClose}>
        {t('metrics.close')}
      </Button>
      <Button type="button" disabled>
        {label}
        <Soon />
      </Button>
    </DialogFooter>
  )
}

function SizeChange({ m, to, infra, onClose }: { m: Machine; to?: string; infra: Infrastructure; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const role = machineRole(m.name)
  const [pick, setPick] = useState(to ?? m.sizes.find((s) => s.type !== m.type && (s.hourly ?? 0) > (m.hourly ?? 0))?.type ?? m.type)
  const target = m.sizes.find((s) => s.type === pick)
  const others = infra.routers.filter((r) => r.instance !== m.id)
  const down = target != null && m.hourly != null && target.hourly != null && target.hourly < m.hourly
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('metrics.resizeMachine', { role: roleLabel(role, t) })}</DialogTitle>
        <DialogDescription>
          {t('metrics.resizeNow', { region: metricRegion(m.region, t), type: m.type, resources: m.sizes.find((s) => s.type === m.type) ? sizeLabel(m.sizes.find((s) => s.type === m.type)!, t) : m.type })}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {m.sizes.map((s) => (
            <button
              key={s.type}
              type="button"
              onClick={() => setPick(s.type)}
              className={cn('rounded-xl border px-3 py-2 text-left transition-colors hover:bg-muted/60', pick === s.type && 'border-signal bg-signal-soft')}
            >
              <span className="block text-xs font-semibold text-foreground">
                {s.type}
                {s.type === m.type && <span className="ml-1 font-normal text-muted-foreground">{t('metrics.nowParen')}</span>}
              </span>
              <span className="block text-2xs text-muted-foreground">{sizeLabel(s, t)}</span>
              <span className="tnum block text-2xs text-muted-foreground">{t('usage.monthly', { amount: money(monthly(s.hourly), t) })}</span>
            </button>
          ))}
        </div>
        {target && target.type !== m.type && (
          <>
            <CostLine from={monthly(m.hourly)} to={monthly(target.hourly)} />
            {down && role === 'Router' && (
              <p className="flex gap-2 rounded-xl bg-warning-soft px-3 py-2 text-xs text-warning">
                <Info className="mt-0.5 size-3.5 shrink-0" />{t('metrics.smallerRouterWarning')}
              </p>
            )}
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">{t('metrics.whatHappens')}</p>
              <Steps
                steps={
                  role === 'Router'
                    ? [
                        others.length
                          ? t('metrics.resizeRedirect', { routers: new Intl.ListFormat(i18n.language).format(others.map((r) => metricRegion(r.region, t))) })
                          : t('metrics.resizeOnlyRouter'),
                        t('metrics.resizeAws', { type: target.type }),
                        t('metrics.resizeHealthy'),
                      ]
                    : [
                        t('metrics.resizeBufferLogs'),
                        t('metrics.resizeAws', { type: target.type }),
                        t('metrics.resizeLogsCatchUp'),
                      ]
                }
              />
            </div>
          </>
        )}
      </div>
      <NotYet onClose={onClose} label={t('metrics.changeSize')} />
    </>
  )
}

function DiskChange({ m, onClose }: { m: Machine; onClose: () => void }) {
  const { t } = useTranslation()
  const [add, setAdd] = useState(20)
  const now = m.diskGb ?? 0
  const per = m.diskGbMonth
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('metrics.moreDisk')}</DialogTitle>
        <DialogDescription>
          {t('metrics.diskCurrent', { machine: roleLabel(machineRole(m.name), t), region: metricRegion(m.region, t), size: m.diskGb != null ? `${m.diskGb} GB` : t('metrics.diskSizeUnread') })}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          {[10, 20, 50, 100].map((n) => (
            <button key={n} type="button" onClick={() => setAdd(n)} className={cn('rounded-full border px-3.5 py-1.5 text-sm transition-colors hover:bg-muted/60', add === n && 'border-signal bg-signal-soft text-foreground')}>
              +{n} GB
            </button>
          ))}
        </div>
        <CostLine from={per != null ? now * per : null} to={per != null ? (now + add) * per : null} />
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t('metrics.whatHappens')}</p>
          <Steps steps={[t('metrics.expandAws', { size: now + add }), t('metrics.expandFilesystem'), t('metrics.expandCooldown')]} />
        </div>
      </div>
      <NotYet onClose={onClose} label={t('metrics.addSpace')} />
    </>
  )
}

function LimitChange({ l, onClose }: { l: Limit; onClose: () => void }) {
  const { t } = useTranslation()
  const [value, setValue] = useState(l.ask[0] ?? 0)
  const [why, setWhy] = useState<string | null>(null)
  const defaultWhy = t('metrics.awsReasonExample', { region: l.region, limit: l.name })
  return (
    <>
      <DialogHeader>
        <DialogTitle>{t('metrics.askAws')}</DialogTitle>
        <DialogDescription>
          {t('metrics.limitCurrent', { name: l.name, region: metricRegion(l.region, t), limit: l.allowed == null ? t('metrics.limitAwsSets') : l.format(l.allowed) })} {l.allowed != null && !l.known && t('metrics.usualLimit')}
        </DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t('metrics.newLimit')}</p>
          <div className="flex flex-wrap gap-2">
            {l.ask.map((n) => (
              <button key={n} type="button" onClick={() => setValue(n)} className={cn('tnum rounded-full border px-3.5 py-1.5 text-sm transition-colors hover:bg-muted/60', value === n && 'border-signal bg-signal-soft text-foreground')}>
                {l.format(n)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t('metrics.requestReason')}</p>
          <Textarea aria-label={t('metrics.requestReason')} value={why ?? defaultWhy} onChange={(e) => setWhy(e.target.value)} rows={3} />
        </div>
        <Steps steps={l.steps ?? [t('metrics.awsQuotaStep'), t('metrics.awsReviewStep'), t('metrics.awsApprovalStep')]} />
      </div>
      <NotYet onClose={onClose} label={t('metrics.sendRequest')} />
    </>
  )
}

function RegionChange({ region, infra, onClose }: { region?: string; infra: Infrastructure; onClose: () => void }) {
  const { t } = useTranslation()
  const option = infra.regionOptions?.find((o) => o.region === region)
  const machine = monthly(option?.hourly ?? null)
  return (
    <>
      <DialogHeader>
        <DialogTitle>{region ? t('metrics.addRouterIn', { region: metricRegion(region, t) }) : t('metrics.addRouterElsewhere')}</DialogTitle>
        <DialogDescription>{region ? <span className="font-mono">{region}</span> : t('metrics.pickRegion')}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 rounded-xl border bg-muted/40 px-4 py-3">
          <div>
            <p className="text-2xs text-muted-foreground">{t('metrics.regionBaseMonthly')}</p>
            <p className="tnum text-sm font-semibold text-foreground">{t('metrics.approxAmount', { amount: money(machine != null ? machine + 0.005 * MONTH_HOURS : null, t) })}</p>
          </div>
          <span className="text-right text-2xs text-muted-foreground">
            t4g.small {money(machine, t)}
            <br />{t('metrics.regionAddressCost', { amount: usd(0.005 * MONTH_HOURS) })}
          </span>
        </div>
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">{t('metrics.whatHappens')}</p>
          <Steps
            steps={[
              t('metrics.regionStartRouter'),
              t('metrics.regionCopies'),
              t('metrics.regionRouteStep'),
            ]}
          />
        </div>
        <p className="flex gap-2 text-xs text-muted-foreground">
          <ArrowUpRight className="mt-0.5 size-3.5 shrink-0" />
          {t('metrics.newRegionLimit')}
        </p>
      </div>
      <NotYet onClose={onClose} label={t('metrics.addRegion')} />
    </>
  )
}
