/*
 * Settings → Resources, on a server of one's own: what a project's app gets while the server is
 * short of processor time, and what becomes of visitors it has no time for: they go to another
 * address where the app runs, if the project has one, or wait in line, and else hear that the site is
 * busy (crates/router/src/gate.rs and overflow.rs in forkrail/forkrail).
 */

import { useTranslation } from 'react-i18next'
import { type ReactNode, useState } from 'react'

import { SaveButton, SettingCard } from '#/components/settings'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group'
import { type Busy, type Priority, MAX_WAIT_S, siteOf } from '#/lib/busy'

const PRIORITY: Record<Priority, { label: string; what: string }> = {
  high: { label: 'metrics.busyHigh', what: 'metrics.busyHighDesc' },
  normal: { label: 'metrics.busyNormal', what: 'metrics.busyNormalDesc' },
  low: { label: 'metrics.busyLow', what: 'metrics.busyLowDesc' },
}

function Choice<T extends string>({ label, value, of, onChange }: { label: string; value: T; of: Record<T, { label: string; what: string }>; onChange: (v: T) => void }) {
  return (
    <Part label={label} what={of[value].what}>
      <ToggleGroup type="single" variant="outline" value={value} onValueChange={(v) => v && onChange(v as T)} className="flex-wrap" spacing={1} aria-label={label}>
        {(Object.keys(of) as T[]).map((v) => (
          <ToggleGroupItem key={v} value={v} className="h-8 px-2.5 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background">
            {of[v].label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Part>
  )
}

function Part({ label, what, children }: { label: string; what: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
      <p className="text-xs text-muted-foreground">{what}</p>
    </div>
  )
}

export function BusyCard({ was, disk, saving, onSave }: { was: Busy; disk: boolean; saving: boolean; onSave: (busy: Busy) => void }) {
  const { t } = useTranslation()
  const options = Object.fromEntries(Object.entries(PRIORITY).map(([key, option]) => [key, { label: t(option.label), what: t(option.what) }])) as typeof PRIORITY
  const [priority, setPriority] = useState(was.priority)
  const [typed, setTyped] = useState(String(was.waitS))
  const [address, setAddress] = useState(was.overflow ?? '')
  const waitS = typed === '' || Number(typed) > MAX_WAIT_S ? NaN : Number(typed)
  const overflow = address.trim() ? siteOf(address) : null
  const wrong = Number.isNaN(waitS) ? t('metrics.busyWaitInvalid', { max: MAX_WAIT_S }) : address.trim() && !overflow ? t('metrics.busyAddressInvalid') : null
  const dirty = !wrong && (priority !== was.priority || waitS !== was.waitS || overflow !== was.overflow)
  return (
    <SettingCard
      title={t('metrics.busyTimes')}
      description={t('metrics.busyDesc')}
      hint={wrong ? <span className="text-destructive">{wrong}</span> : t('metrics.busyHint')}
      action={<SaveButton busy={saving} dirty={dirty} onClick={() => onSave({ priority, waitS, overflow })} />}
    >
      <div className="flex flex-col gap-6">
        <Choice label={t('metrics.busyPriority')} value={priority} of={options} onChange={setPriority} />
        <Part label={t('metrics.busyWait')} what={waitS === 0 ? t('metrics.busyNoWait') : t('metrics.busyWaitHint')}>
          <InputGroup className="max-w-64">
            <InputGroupInput value={typed} onChange={(e) => setTyped(e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" aria-label={t('metrics.busyWaitLabel')} aria-invalid={Number.isNaN(waitS)} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>{t('metrics.seconds')}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        </Part>
        <Part
          label={t('metrics.busyAddress')}
          what={
            <>
              {t('metrics.busyAddressHint')}
              {disk && t('metrics.busyAddressDisk')}
            </>
          }
        >
          <InputGroup className="max-w-md">
            <InputGroupInput value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://shop.example.com" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} aria-label={t('metrics.busyAddress')} aria-invalid={!!address.trim() && !overflow} />
          </InputGroup>
        </Part>
      </div>
    </SettingCard>
  )
}
