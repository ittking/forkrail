/*
 * Settings → Functions → Function memory: the size each running copy of the
 * project's function gets, the same in every region it runs in. Lambda gives
 * CPU in proportion to memory (1,769 MB is one vCPU, 10,240 MB six), so each
 * size shows its CPU, as Vercel's Function CPU setting does; its price shows
 * on hover. Any size Lambda allows can be typed in. On a server of one's own
 * it's the most a copy of the app may take, and each size shows what share of
 * the server that is.
 */

import { useState } from 'react'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'

import { SaveButton, SettingCard } from '#/components/settings'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'
import type { FunctionSettings } from '#/lib/data/types'
import { USAGE_ITEMS } from '#/lib/usage'
import { cn } from '#/lib/utils'

/** forkrail's memory for a project that sets none (crates/common routes.rs DEFAULT_MEMORY_MB). */
export const DEFAULT_MEMORY_MB = 640
/** Lambda's limits, in MB. */
export const MEMORY_MIN_MB = 128
export const MEMORY_MAX_MB = 10_240

/** The sizes offered; any other is typed in. */
const SIZES = [256, 512, 640, 768, 1024, 1769, 2048, 3008, 4096] as const
/** On a server, where no size has more processor than another; those the server has. */
const SERVER_SIZES = [256, 512, 640, 1024, 1536, 2048, 4096, 8192] as const
const MB_PER_VCPU = 1769
/** Lambda never gives a function more than six. */
const MAX_VCPU = 6
const GB_HOUR = USAGE_ITEMS.find((i) => i.key === 'duration')?.price ?? 0.048

/** The CPU Lambda gives a function of `mb`: "0.43 vCPU", "1 vCPU", "1.7 vCPU". */
export function vcpuOf(mb: number) {
  const v = Math.min(MAX_VCPU, mb / MB_PER_VCPU)
  const shown = v < 1 ? v.toFixed(2) : v.toFixed(1).replace(/\.0$/, '')
  return `${shown} vCPU`
}

/** What an hour of one running copy costs at `mb`: "$0.036". */
export function hourlyOf(mb: number) {
  const usd = (mb / 1024) * GB_HOUR
  return `$${usd < 1 ? usd.toFixed(3) : usd.toFixed(2)}`
}

export function memoryProblem(mb: number, max: number = MEMORY_MAX_MB) {
  if (!Number.isInteger(mb) || mb < MEMORY_MIN_MB || mb > max) return `From ${MEMORY_MIN_MB} to ${max.toLocaleString('en-US')} MB.`
  return null
}

const CUSTOM = 'custom'

export function FunctionMemoryCard({
  f,
  production,
  busy,
  onSave,
}: {
  f: FunctionSettings
  /** What production runs now, if there is one. */
  production: FunctionSettings['production']
  busy: boolean
  /** null: back to the default. */
  onSave: (memoryMb: number | null) => void
}) {
  const saved = f.memoryMb ?? DEFAULT_MEMORY_MB
  const server = f.server
  const max = server?.memoryMb ?? MEMORY_MAX_MB
  const sizes: readonly number[] = server ? SERVER_SIZES.filter((mb) => mb <= max) : SIZES
  const offered = (mb: number) => sizes.includes(mb)
  const [choice, setChoice] = useState(offered(saved) ? String(saved) : CUSTOM)
  const [custom, setCustom] = useState(offered(saved) ? '' : String(saved))

  const chosen = choice === CUSTOM ? (custom === '' ? NaN : Number(custom)) : Number(choice)
  const problem = choice === CUSTOM ? (custom === '' ? 'Type a size.' : memoryProblem(chosen, max)) : null
  const dirty = !problem && chosen !== saved

  const pinned = f.pinned.memoryMb
  const floor = f.pinned.floor?.memoryMb ?? null
  const limit = f.memoryLimitMb ?? null
  const hint = problem ? (
    <span className="text-destructive">{problem}</span>
  ) : limit !== null && chosen > limit ? (
    `This AWS account allows ${limit.toLocaleString('en-US')} MB for now, so deployments get ${limit.toLocaleString('en-US')} MB until AWS raises it.`
  ) : pinned !== null ? (
    `Production's vercel.json sets ${pinned} MB, which wins over this.`
  ) : floor !== null && floor > chosen ? (
    `${server ? "Production's vercel.json" : "A function in production's vercel.json"} asks for ${floor} MB, so the deployment gets at least that.`
  ) : production ? (
    server ? `Production may use up to ${production.memoryMb.toLocaleString('en-US')} MB. This server has ${server.memoryMb.toLocaleString('en-US')} MB.` : `Production runs ${production.memoryMb.toLocaleString('en-US')} MB.`
  ) : (
    'No production deployment yet.'
  )

  const tile = (selected: boolean) =>
    cn(
      'flex min-w-0 flex-col items-start rounded-lg border px-3 py-2 text-left outline-none transition-colors',
      'hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/50',
      selected && 'border-foreground bg-muted/60 hover:border-foreground',
    )
  // What a size comes to: its processor and price on Lambda, its share of a server.
  const share = (mb: number) => `${Math.round((mb / max) * 100)}% of the server`
  const comesTo = (mb: number) => (server ? share(mb) : vcpuOf(mb))
  const price = (mb: number) => (server ? share(mb) : `${hourlyOf(mb)} an hour`)
  const title = server ? 'Memory limit' : 'Function memory'

  return (
    <SettingCard
      title={title}
      description={
        server
          ? `The most memory one copy of the app may take. It uses only what it needs, and starts again if it goes over, so one app that misbehaves can't take the whole server down. ${DEFAULT_MEMORY_MB} MB is the default.`
          : `The same in every region the function runs in. CPU scales with memory: 1,769 MB is one vCPU. ${DEFAULT_MEMORY_MB} MB is the default.`
      }
      hint={hint}
      action={<SaveButton busy={busy} dirty={dirty} onClick={() => onSave(chosen === DEFAULT_MEMORY_MB ? null : chosen)} />}
    >
      {limit !== null && (
        <p className="mb-3 rounded-lg border bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          This new AWS account lets each function use up to <span className="tnum font-medium text-foreground">{limit.toLocaleString('en-US')} MB</span> for now. AWS raises the limit as the account gets used.
        </p>
      )}
      <div className="@container">
        <RadioGroupPrimitive.Root value={choice} onValueChange={setChoice} aria-label={title} className="grid grid-cols-3 gap-1.5 @md:grid-cols-5">
          {sizes.map((mb) => (
            <Tooltip key={mb}>
              <TooltipTrigger asChild>
                <RadioGroupPrimitive.Item value={String(mb)} className={tile(choice === String(mb))}>
                  <span className="tnum text-sm font-medium">{mb.toLocaleString('en-US')} MB</span>
                  <span className="tnum text-xs text-muted-foreground">{comesTo(mb)}</span>
                </RadioGroupPrimitive.Item>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="tnum">
                {mb === DEFAULT_MEMORY_MB ? `The default. ${price(mb)}` : price(mb)}
              </TooltipContent>
            </Tooltip>
          ))}
          <Tooltip>
            <TooltipTrigger asChild>
              <RadioGroupPrimitive.Item value={CUSTOM} className={cn(tile(choice === CUSTOM), 'col-span-3 @md:col-span-1')}>
                <span className="text-sm font-medium">Custom</span>
                <span className="tnum text-xs text-muted-foreground">{choice === CUSTOM && !problem ? comesTo(chosen) : 'Any size'}</span>
              </RadioGroupPrimitive.Item>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="tnum">
              {choice === CUSTOM && !problem ? price(chosen) : `${MEMORY_MIN_MB} to ${max.toLocaleString('en-US')} MB`}
            </TooltipContent>
          </Tooltip>
        </RadioGroupPrimitive.Root>
      </div>
      {choice === CUSTOM && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <InputGroup className="h-8 w-36">
            <InputGroupInput
              value={custom}
              onChange={(e) => setCustom(e.target.value.replace(/\D/g, '').slice(0, 5))}
              inputMode="numeric"
              placeholder="e.g. 2560"
              aria-label="Custom memory in MB"
              aria-invalid={!!problem && custom !== ''}
              className="tnum"
              autoFocus={custom === ''}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>MB</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          <span className="text-xs text-muted-foreground">
            {MEMORY_MIN_MB} to {max.toLocaleString('en-US')} MB
          </span>
        </div>
      )}
    </SettingCard>
  )
}
