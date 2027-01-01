/*
 * Settings → Resources, on a server of one's own: what a project's app may take of the server. It
 * runs there as any program does, so what Lambda needs settings for isn't here: every running copy
 * takes visitors together, and there are no regions, no cold starts and no price by the size.
 */

import { useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'

import { useDeploymentActions } from '#/components/actions'
import { BusyCard } from '#/components/busy-card'
import { Meter } from '#/components/common'
import { DiskNotice } from '#/components/disk-notice'
import { DEFAULT_MEMORY_MB, FunctionMemoryCard } from '#/components/function-memory'
import { useFunctionSave } from '#/components/function-save'
import { SaveButton, SettingCard } from '#/components/settings'
import { Button } from '#/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { q } from '#/lib/api'
import { diskSize } from '#/lib/backups'
import { MAX_COPIES, MAX_DISK_GB, PREVIEWS_DISK_GB, maxDurationLimit } from '#/lib/concurrency'
import type { FunctionSettings } from '#/lib/data/types'
import { useQuery } from '#/lib/react-query'

const DEFAULT_TIMEOUT_S = 300
const LONGEST_S = maxDurationLimit(true)

/** Digits typed into a field: a whole number from 1 to `max`, null when left empty (the default), NaN when neither. */
function whole(typed: string, max: number) {
  if (typed === '') return null
  const n = Number(typed)
  return Number.isInteger(n) && n >= 1 && n <= max ? n : NaN
}

function NumberField({ value, onChange, digits, placeholder, unit, label, invalid }: { value: string; onChange: (v: string) => void; digits: number; placeholder: string; unit: string; label: string; invalid: boolean }) {
  return (
    <InputGroup className="max-w-64">
      <InputGroupInput
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, digits))}
        inputMode="numeric"
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={invalid}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>{unit}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  )
}

export function ServerResourceCards({ project, f, server, runtime }: { project: string; f: FunctionSettings; server: NonNullable<FunctionSettings['server']>; runtime: string }) {
  const { data: list } = useQuery(q.deployments(project))
  const production = list?.deployments.find((d) => d.current)
  const actions = useDeploymentActions()
  const { save, saving } = useFunctionSave(project, production)
  const [timeout, setTimeoutS] = useState(f.maxDurationS === null ? '' : String(f.maxDurationS))
  const [copies, setCopies] = useState(server.copies === null ? '' : String(server.copies))

  // What the next deployment gets: production's vercel.json, else the setting, else the default.
  const floor = f.pinned.floor
  const next = {
    memoryMb: Math.max(f.pinned.memoryMb ?? f.memoryMb ?? DEFAULT_MEMORY_MB, floor?.memoryMb ?? 0),
    timeoutS: Math.max(f.pinned.maxDurationS ?? f.maxDurationS ?? DEFAULT_TIMEOUT_S, floor?.maxDurationS ?? 0),
  }
  const prod = f.production
  const differs = prod && (prod.memoryMb !== next.memoryMb || prod.maxDurationS !== next.timeoutS)
  const seconds = whole(timeout, LONGEST_S)
  const wanted = whole(copies, MAX_COPIES)
  // A Go or Rust program uses every processor itself: the router starts one copy of it (registry.rs).
  const spreads = /^(node|python)/i.test(runtime)
  const automatic = spreads ? server.processors : 1

  return (
    <>
      <p className="text-sm text-muted-foreground">What the project&rsquo;s app may take of this server. The memory limit and the timeout apply from the next deployment or redeploy, and a deployment&rsquo;s vercel.json wins over them.</p>
      {differs && production && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-signal-line bg-signal-soft px-5 py-3.5 text-sm">
          <p className="min-w-0">
            Production runs with up to {prod.memoryMb.toLocaleString('en-US')} MB and {prod.maxDurationS} s. The next deployment gets {next.memoryMb.toLocaleString('en-US')} MB and {next.timeoutS} s.
          </p>
          <Button size="sm" variant="outline" onClick={() => actions.open('redeploy', production)}>
            <RotateCcw />
            Redeploy production
          </Button>
        </div>
      )}

      <FunctionMemoryCard f={f} production={prod} busy={saving === 'Memory limit'} onSave={(memoryMb) => void save('Memory limit', { memoryMb })} />

      <SettingCard
        title="Copies"
        description={
          spreads
            ? 'One running copy of the app takes every visitor at once. Another starts by itself only when the first keeps a processor busy, and stops when it’s no longer needed.'
            : 'One running copy of the app takes every visitor at once, on every processor it can use.'
        }
        hint={
          Number.isNaN(wanted) ? (
            <span className="text-destructive">From 1 to {MAX_COPIES}.</span>
          ) : (
            'Set it to 1 if the app keeps something in its own memory that all visitors share, like a chat room. Applies within seconds, no redeploy.'
          )
        }
        action={<SaveButton busy={saving === 'Copies'} dirty={!Number.isNaN(wanted) && wanted !== server.copies} onClick={() => void save('Copies', { copies: wanted })} />}
      >
        <NumberField value={copies} onChange={setCopies} digits={2} placeholder={`Automatic (up to ${automatic})`} unit="at most" label="Copies at most" invalid={Number.isNaN(wanted)} />
        <p className="mt-2 text-xs text-muted-foreground">
          {spreads ? `Automatic is one for each processor, and this server has ${server.processors === 1 ? 'one' : server.processors}.` : 'Automatic is one: a program like this spreads over the processors itself.'}
        </p>
      </SettingCard>

      <SettingCard
        title="Request timeout"
        description="How long a request may take before it’s ended with an error, so a request that hangs doesn’t hold on to the app forever."
        hint={
          Number.isNaN(seconds) ? (
            <span className="text-destructive">From 1 to {LONGEST_S.toLocaleString('en-US')} seconds, which is a day.</span>
          ) : f.pinned.maxDurationS !== null ? (
            `Production's vercel.json sets ${f.pinned.maxDurationS} s, which wins over this.`
          ) : prod ? (
            `Production allows ${prod.maxDurationS} s. The most is a day, ${LONGEST_S.toLocaleString('en-US')} seconds.`
          ) : (
            'No production deployment yet.'
          )
        }
        action={<SaveButton busy={saving === 'Request timeout'} dirty={!Number.isNaN(seconds) && seconds !== f.maxDurationS} onClick={() => void save('Request timeout', { maxDurationS: seconds })} />}
      >
        <NumberField value={timeout} onChange={setTimeoutS} digits={5} placeholder={`Default (${DEFAULT_TIMEOUT_S})`} unit="seconds" label="Request timeout in seconds" invalid={Number.isNaN(seconds)} />
      </SettingCard>
      <BusyCard was={server.busy} disk={server.diskGb !== null} saving={saving === 'Busy times'} onSave={(busy) => void save('Busy times', { busy })} />
      <DiskCard project={project} gb={server.diskGb} busy={saving === 'Disk'} onSave={(diskGb) => void save('Disk', { diskGb })} />
      {actions.dialogs}
    </>
  )
}

/** The project's disk: a folder that outlives its app's copies and deployments (crates/helper/src/disk.rs in forkrail/forkrail). */
function DiskCard({ project, gb, busy, onSave }: { project: string; gb: number | null; busy: boolean; onSave: (gb: number | null) => void }) {
  const [typed, setTyped] = useState(gb === null ? '' : String(gb))
  const [sure, setSure] = useState(false)
  const { data: use } = useQuery(q.disk(project))
  const wanted = whole(typed, MAX_DISK_GB)
  const smaller = wanted !== null && gb !== null && wanted < gb
  const off = gb !== null && wanted === null
  // What the server has room for. One that doesn't exist yet may take it all.
  const most = use?.roomGb == null ? MAX_DISK_GB : Math.min(MAX_DISK_GB, (gb ?? 0) + use.roomGb)
  const noRoom = wanted !== null && wanted > most && wanted !== gb
  const disk = use?.production
  // A notification leads here (`#disk`), before the card is there to scroll to.
  useEffect(() => {
    if (window.location.hash === '#disk') document.getElementById('disk')?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <SettingCard
      id="disk"
      title="Disk"
      description={
        <>
          A folder, <code className="font-mono text-xs">/data</code>, whose files stay across deploys and restarts: for SQLite, uploads or whatever else the app writes itself. Without one, what an app writes is gone with its next start.
        </>
      }
      hint={
        Number.isNaN(wanted) ? (
          <span className="text-destructive">From 1 to {MAX_DISK_GB.toLocaleString('en-US')} GB.</span>
        ) : smaller ? (
          <span className="text-destructive">It has {gb} GB, and a disk only gets larger.</span>
        ) : noRoom ? (
          <span className="text-destructive">{most <= (gb ?? 0) ? 'The server’s own disk has no room to make it larger.' : `The server has room for ${most.toLocaleString('en-US')} GB at most.`}</span>
        ) : off ? (
          'The app starts again without it. Its files stay on the server until the project is deleted, for when you turn it on again.'
        ) : (
          'Applies within seconds, no redeploy: the app starts again with it. Only what’s written takes room on the server.'
        )
      }
      action={
        sure && off ? (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setSure(false)}>
              Keep it
            </Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => onSave(null)}>
              Turn off
            </Button>
          </div>
        ) : (
          <SaveButton busy={busy} dirty={!Number.isNaN(wanted) && !smaller && !noRoom && wanted !== gb} onClick={() => (off ? setSure(true) : onSave(wanted))} />
        )
      }
    >
      {gb !== null && <DiskNotice project={project} className="mb-4" />}
      <NumberField value={typed} onChange={setTyped} digits={4} placeholder="None" unit="GB" label="Disk in GB" invalid={Number.isNaN(wanted) || smaller || noRoom} />
      {gb !== null && disk && (
        <div className="mt-3 max-w-64">
          <Meter value={disk.gb * 1024 - disk.leftMb} max={disk.gb * 1024} tone={disk.fills === 'full' ? 'error' : disk.fills ? 'warning' : 'chart'} />
          <p className="mt-1.5 text-xs text-muted-foreground">
            {diskSize(disk.usedMb)} of {disk.gb} GB used
          </p>
        </div>
      )}
      {gb !== null && (
        <p className="mt-2 text-xs text-muted-foreground">
          Previews share one of their own of {Math.min(gb, PREVIEWS_DISK_GB)} GB, so they never touch production&rsquo;s files.
        </p>
      )}
    </SettingCard>
  )
}
