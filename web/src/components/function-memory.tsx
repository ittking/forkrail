/** The memory limit per running app instance on this server. */

import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'

import { SaveButton, SettingCard } from '#/components/settings'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '#/components/ui/tooltip'
import type { FunctionSettings } from '#/lib/data/types'
import { cn } from '#/lib/utils'

/** orbit's memory for a project that sets none (crates/common routes.rs DEFAULT_MEMORY_MB). */
export const DEFAULT_MEMORY_MB = 640
const MEMORY_MIN_MB = 128
const SERVER_SIZES = [256, 512, 640, 1024, 1536, 2048, 4096, 8192] as const
const CUSTOM = 'custom'

export function FunctionMemoryCard({
  f,
  production,
  server,
  busy,
  onSave,
}: {
  f: FunctionSettings
  /** What production runs now, if there is one. */
  production: FunctionSettings['production']
  server: NonNullable<FunctionSettings['server']>
  busy: boolean
  /** null: back to the default. */
  onSave: (memoryMb: number | null) => void
}) {
  const { t } = useTranslation()
  const saved = f.memoryMb ?? DEFAULT_MEMORY_MB
  const max = server.memoryMb
  const sizes: readonly number[] = SERVER_SIZES.filter((mb) => mb <= max)
  const offered = (mb: number) => sizes.includes(mb)
  const [choice, setChoice] = useState(offered(saved) ? String(saved) : CUSTOM)
  const [custom, setCustom] = useState(offered(saved) ? '' : String(saved))

  const chosen = choice === CUSTOM ? (custom === '' ? NaN : Number(custom)) : Number(choice)
  const problem = choice === CUSTOM ? (custom === '' ? t('project.memoryEnter') : (!Number.isInteger(chosen) || chosen < MEMORY_MIN_MB || chosen > max) ? t('project.memoryInvalid', { min: MEMORY_MIN_MB, max: max.toLocaleString('en-US') }) : null) : null
  const dirty = !problem && chosen !== saved

  const pinned = f.pinned.memoryMb
  const floor = f.pinned.floor?.memoryMb ?? null
  const hint = problem ? (
    <span className="text-destructive">{problem}</span>
  ) : pinned !== null ? (
    t('project.memoryPinned', { memory: pinned })
  ) : floor !== null && floor > chosen ? (
    t('project.memoryFloor', { source: t('project.productionFile'), memory: floor })
  ) : production ? (
    t('project.memoryServerProd', { memory: production.memoryMb.toLocaleString('en-US'), total: max.toLocaleString('en-US') })
  ) : (
    t('project.noProduction')
  )

  const tile = (selected: boolean) =>
    cn(
      'flex min-w-0 flex-col items-start rounded-lg border px-3 py-2 text-left outline-none transition-colors',
      'hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/50',
      selected && 'border-foreground bg-muted/60 hover:border-foreground',
    )
  // Show the memory share for this size.
  const share = (mb: number) => t('project.memoryShare', { percent: Math.round((mb / max) * 100) })
  const title = t('project.memoryLimit')

  return (
    <SettingCard
      title={title}
      description={t('project.memoryServerDesc', { memory: DEFAULT_MEMORY_MB })}
      hint={hint}
      action={<SaveButton busy={busy} dirty={dirty} onClick={() => onSave(chosen === DEFAULT_MEMORY_MB ? null : chosen)} />}
    >
      <div className="@container">
        <RadioGroupPrimitive.Root value={choice} onValueChange={setChoice} aria-label={title} className="grid grid-cols-3 gap-1.5 @md:grid-cols-5">
          {sizes.map((mb) => (
            <Tooltip key={mb}>
              <TooltipTrigger asChild>
                <RadioGroupPrimitive.Item value={String(mb)} className={tile(choice === String(mb))}>
                  <span className="tnum text-sm font-medium">{mb.toLocaleString('en-US')} MB</span>
                  <span className="tnum text-xs text-muted-foreground">{share(mb)}</span>
                </RadioGroupPrimitive.Item>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="tnum">
                {share(mb)}
              </TooltipContent>
            </Tooltip>
          ))}
          <Tooltip>
            <TooltipTrigger asChild>
              <RadioGroupPrimitive.Item value={CUSTOM} className={cn(tile(choice === CUSTOM), 'col-span-3 @md:col-span-1')}>
                <span className="text-sm font-medium">{t('project.custom')}</span>
                <span className="tnum text-xs text-muted-foreground">{choice === CUSTOM && !problem ? share(chosen) : t('project.memoryAny')}</span>
              </RadioGroupPrimitive.Item>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="tnum">
              {choice === CUSTOM && !problem ? share(chosen) : t('project.memoryRange', { min: MEMORY_MIN_MB, max: max.toLocaleString('en-US') })}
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
              placeholder={t('project.memoryExample')}
              aria-label={t('project.memoryCustomLabel')}
              aria-invalid={!!problem && custom !== ''}
              className="tnum"
              autoFocus={custom === ''}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>MB</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          <span className="text-xs text-muted-foreground">
            {t('project.memoryRange', { min: MEMORY_MIN_MB, max: max.toLocaleString('en-US') })}
          </span>
        </div>
      )}
    </SettingCard>
  )
}
