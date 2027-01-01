/*
 * Settings → Resources, on a server of one's own: what a project's app gets while the server is
 * short of processor time, and what becomes of visitors it has no time for: they go to another
 * address where the app runs, if the project has one, or wait in line, and else hear that the site is
 * busy (crates/router/src/gate.rs and overflow.rs in forkrail/forkrail).
 */

import { type ReactNode, useState } from 'react'

import { SaveButton, SettingCard } from '#/components/settings'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group'
import { type Busy, type Priority, MAX_WAIT_S, siteOf } from '#/lib/busy'

const PRIORITY: Record<Priority, { label: string; what: string }> = {
  high: { label: 'High', what: 'Production gets four times the processor time of a normal app when several want it.' },
  normal: { label: 'Normal', what: 'Production shares the processor evenly with other normal apps when several want it.' },
  low: { label: 'Low', what: 'Production gets a quarter of a normal app’s processor time when several want it.' },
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
  const [priority, setPriority] = useState(was.priority)
  const [typed, setTyped] = useState(String(was.waitS))
  const [address, setAddress] = useState(was.overflow ?? '')
  const waitS = typed === '' || Number(typed) > MAX_WAIT_S ? NaN : Number(typed)
  const overflow = address.trim() ? siteOf(address) : null
  const wrong = Number.isNaN(waitS) ? `Wait in line: from 0 to ${MAX_WAIT_S} seconds.` : address.trim() && !overflow ? 'Another address: a site such as https://shop.example.com, without a path.' : null
  const dirty = !wrong && (priority !== was.priority || waitS !== was.waitS || overflow !== was.overflow)
  return (
    <SettingCard
      title="Busy times"
      description="What happens when more people visit than the server has time for. They go to the app’s other address if it has one, or wait in line, and only those whose turn doesn’t come are told that the site is busy."
      hint={wrong ? <span className="text-destructive">{wrong}</span> : 'Applies within seconds, no redeploy. Previews always come after production.'}
      action={<SaveButton busy={saving} dirty={dirty} onClick={() => onSave({ priority, waitS, overflow })} />}
    >
      <div className="flex flex-col gap-6">
        <Choice label="Priority" value={priority} of={PRIORITY} onChange={setPriority} />
        <Part label="Wait in line" what={waitS === 0 ? 'Visitors that the app has no time for are told so at once.' : 'How long a visitor waits for a turn at most. The app takes the next one as soon as it has time.'}>
          <InputGroup className="max-w-64">
            <InputGroupInput value={typed} onChange={(e) => setTyped(e.target.value.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" aria-label="Wait in line, in seconds" aria-invalid={Number.isNaN(waitS)} />
            <InputGroupAddon align="inline-end">
              <InputGroupText>seconds</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
        </Part>
        <Part
          label="Another address where this app runs"
          what={
            <>
              Visitors that the app has no time for go there and get its answer from there, still at this site’s own address. It can be any host: a second server, Vercel, Netlify. You deploy the app there yourself, with its own way to the database. That host sees all of them as one visitor, this server, so let its IPv4 and IPv6 addresses through any limit there.
              {disk && ' That copy doesn’t have the files on this app’s disk.'}
            </>
          }
        >
          <InputGroup className="max-w-md">
            <InputGroupInput value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://shop.example.com" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} aria-label="Another address where this app runs" aria-invalid={!!address.trim() && !overflow} />
          </InputGroup>
        </Part>
      </div>
    </SettingCard>
  )
}
