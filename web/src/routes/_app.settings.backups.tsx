import { useState } from 'react'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { CircleX, KeyRound, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Copyable, Tag } from '#/components/common'
import { SettingCard } from '#/components/settings'
import { SettingsSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { backupNow, backupsOff, q, saveBackups } from '#/lib/api'
import { type Backups, backupTime, checkPlace } from '#/lib/backups'
import { ago, bytes, dateTime, duration, num, useNow } from '#/lib/format'

/** Team Settings → Backups, on a server of one's own: where they go, how the last ones went, and how to bring one back. An owner's. */
export const Route = createFileRoute('/_app/settings/backups')({
  beforeLoad: async ({ context }) => {
    if (!(await context.queryClient.ensureQueryData(q.shell())).server) throw redirect({ to: '/settings' })
  },
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Backups – forkrail' }] }),
  component: BackupsPage,
})

const ABOUT = 'All of this server, encrypted, to a bucket of yours each night: projects with the versions you can go back to, settings, secrets, domains, files, disks, databases and who may sign in.'

function BackupsPage() {
  const role = useSuspenseQuery(q.shell()).data.user.role
  if (role !== 'Owner') return <SettingCard title="Backups" description={ABOUT} hint="Only an owner of the team sees and changes this." />
  return <BackupsSettings />
}

function BackupsSettings() {
  const { data } = useSuspenseQuery(q.backups())
  const [recovery, setRecovery] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  const { place } = data.backups
  return (
    <div className="flex flex-col gap-6">
      {recovery && <RecoveryCard recovery={recovery} onDone={() => setRecovery(null)} />}
      {place && !changing ? (
        <StateCard backups={data.backups} working={data.working} serverNow={data.now} onChange={() => setChanging(true)} />
      ) : (
        <PlaceCard
          was={place}
          onCancel={place ? () => setChanging(false) : undefined}
          onSaved={(key) => {
            setRecovery(key)
            setChanging(false)
          }}
        />
      )}
      {place && !changing && data.backups.kept.length > 0 && <KeptCard backups={data.backups} />}
    </div>
  )
}

/* ── the recovery key, once ──────────────────────────────────── */

function RecoveryCard({ recovery, onDone }: { recovery: string; onDone: () => void }) {
  return (
    <SettingCard
      title="Your recovery key"
      description="It opens the backups. Keep it somewhere else than on this server, in a password manager for example: it’s shown only now, and without it nobody can read them, you included."
      hint="Changing where backups go makes a new one, for those made from then on."
      action={
        <Button size="sm" onClick={onDone}>
          I’ve saved it
        </Button>
      }
    >
      <div className="flex items-start gap-3 rounded-xl border bg-muted/40 px-4 py-3">
        <KeyRound className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <Copyable text={recovery} display={<span className="break-all whitespace-normal">{recovery}</span>} />
      </div>
    </SettingCard>
  )
}

/* ── where they go ───────────────────────────────────────────── */

function PlaceCard({ was, onSaved, onCancel }: { was: Backups['place']; onSaved: (recovery: string) => void; onCancel?: () => void }) {
  const client = useQueryClient()
  const [endpoint, setEndpoint] = useState(was?.endpoint ?? '')
  const [region, setRegion] = useState(was && was.region !== 'auto' ? was.region : '')
  const [bucket, setBucket] = useState(was?.bucket ?? '')
  const [keyId, setKeyId] = useState('')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)

  const input = { endpoint, region, bucket, folder: '', keyId, key }
  let problem: string | null = null
  try {
    checkPlace(input)
  } catch (e) {
    problem = (e as Error).message
  }
  const started = !!(endpoint || bucket || keyId || key)

  const save = async () => {
    setBusy(true)
    try {
      const { recovery } = await saveBackups({ data: input })
      await client.invalidateQueries({ queryKey: ['backups'] })
      onSaved(recovery)
    } catch (e) {
      toast.error('Backups weren’t turned on', { description: (e as Error).message, duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title="Backups"
      description={ABOUT}
      hint={started && problem ? <span className="text-error">{problem}</span> : 'A small file is written there and read again first, to see that it works.'}
      action={
        <div className="flex gap-2">
          {onCancel && (
            <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button size="sm" disabled={!!problem || busy} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" />}
            {was ? 'Save' : 'Turn on backups'}
          </Button>
        </div>
      }
    >
      <form
        className="grid max-w-2xl gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!problem && !busy) void save()
        }}
      >
        <Field>
          <FieldLabel htmlFor="backup-endpoint">Storage address</FieldLabel>
          <Input id="backup-endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://ACCOUNT.r2.cloudflarestorage.com" autoComplete="off" spellCheck={false} className="font-mono text-xs" />
          <FieldDescription className="text-xs">Any storage that speaks S3: Cloudflare R2, Backblaze B2, Hetzner, MinIO. Leave it empty for Amazon S3.</FieldDescription>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="backup-bucket">Bucket</FieldLabel>
            <Input id="backup-bucket" value={bucket} onChange={(e) => setBucket(e.target.value)} placeholder="my-backups" autoComplete="off" spellCheck={false} />
          </Field>
          <Field>
            <FieldLabel htmlFor="backup-region">Region</FieldLabel>
            <Input id="backup-region" value={region} onChange={(e) => setRegion(e.target.value)} placeholder={endpoint ? 'auto' : 'us-east-1'} autoComplete="off" spellCheck={false} />
          </Field>
          <Field>
            <FieldLabel htmlFor="backup-key-id">Access key ID</FieldLabel>
            <Input id="backup-key-id" value={keyId} onChange={(e) => setKeyId(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <Field>
            <FieldLabel htmlFor="backup-key">Secret access key</FieldLabel>
            <Input id="backup-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="new-password" />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">Use a key of its own that may read, write and delete in this bucket and nothing else. It’s kept encrypted on this server.</p>
      </form>
    </SettingCard>
  )
}

/* ── how they go ─────────────────────────────────────────────── */

function StateCard({ backups, working, serverNow, onChange }: { backups: Backups; working: boolean; serverNow: number; onChange: () => void }) {
  const client = useQueryClient()
  const now = useNow(serverNow, 30_000)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const { place, last, failed, tested, from } = backups

  const act = async (what: () => Promise<unknown>, trouble: string) => {
    setBusy(true)
    try {
      await what()
      await client.invalidateQueries({ queryKey: ['backups'] })
    } catch (e) {
      toast.error(trouble, { description: (e as Error).message, duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title="Backups"
      description={ABOUT}
      hint="Each night at 02:40 UTC. Those of the last seven days are kept, and one a week for the four weeks before."
      action={
        <div className="flex flex-wrap gap-2">
          {sure ? (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setSure(false)}>
                Keep them on
              </Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void act(async () => backupsOff(), 'Backups weren’t turned off')}>
                Turn off
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setSure(true)}>
                Turn off
              </Button>
              <Button size="sm" variant="outline" disabled={busy || working} onClick={onChange}>
                Change
              </Button>
              <Button size="sm" disabled={busy || working} onClick={() => void act(async () => backupNow(), 'No backup was started')}>
                {working && <Loader2 className="animate-spin" />}
                {working ? 'Backing up…' : 'Back up now'}
              </Button>
            </>
          )}
        </div>
      }
    >
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">Bucket</dt>
          <dd className="mt-1 truncate text-sm" title={`${place?.bucket}/${place?.folder}`}>
            {place?.bucket}
            <span className="mt-1 block truncate text-xs text-muted-foreground">{place?.endpoint ? place.endpoint.replace(/^https?:\/\//, '') : `Amazon S3, ${place?.region}`}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Last backup</dt>
          <dd className="mt-1 text-sm">
            {last ? (
              <>
                <span title={dateTime(last.at * 1000)}>{ago(last.at * 1000, now)}</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  <span className="tnum">{bytes(last.bytes)}</span> in <span className="tnum">{num(last.files)}</span> files{last.disks ? <> and <span className="tnum">{last.disks}</span> {last.disks === 1 ? 'disk' : 'disks'}</> : null}, <span className="tnum">{bytes(last.sent)}</span> sent in {duration(Math.max(1, Math.round(last.took_ms / 1000)))}
                </span>
              </>
            ) : working ? (
              'The first one is being made'
            ) : (
              <>
                None yet
                {from && (
                  <span className="mt-1 block text-xs text-muted-foreground" title={from.folder ? `Those from before are in ${place?.bucket}/${from.folder}` : undefined}>
                    This server was brought back from the one of {dateTime(from.made * 1000)}
                  </span>
                )}
              </>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Can it be brought back?</dt>
          <dd className="mt-1 text-sm">
            {tested ? <Tag tone={tested.why ? 'error' : 'success'}>{tested.why ? 'No' : 'Yes'}</Tag> : '—'}
            <span className="mt-1 block text-xs text-muted-foreground">{tested ? `Tried ${ago(tested.at * 1000, now)}, and again each week` : 'Tried with the first one, then each week'}</span>
          </dd>
        </div>
      </dl>
      {!failed && !!last?.without?.length && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-error/25 bg-error-soft px-4 py-3 text-sm">
          <CircleX className="mt-0.5 size-4 shrink-0 text-error" />
          <p className="min-w-0 break-words">The last backup is missing {last.without.length === 1 ? 'one project’s disk' : `${last.without.length} projects’ disks`}. {last.without.join('; ')}</p>
        </div>
      )}
      {(failed ?? tested?.why) && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-error/25 bg-error-soft px-4 py-3 text-sm">
          <CircleX className="mt-0.5 size-4 shrink-0 text-error" />
          <p className="min-w-0 break-words">{failed ? `The newest try failed ${ago(failed.at * 1000, now)}: ${failed.why}` : tested?.why}</p>
        </div>
      )}
      {sure && <p className="mt-5 text-sm">No more are made, and those in the bucket stay there until you delete them. Turning them on again starts a new folder with a new recovery key.</p>}
    </SettingCard>
  )
}

/* ── those that are there ────────────────────────────────────── */

function KeptCard({ backups }: { backups: Backups }) {
  const { place, kept } = backups
  const command = `sudo forkrail server restore --from ${place?.bucket}/${place?.folder}${place?.endpoint ? ` --endpoint ${place.endpoint}` : ''}${place && place.region !== 'auto' ? ` --bucket-region ${place.region}` : ''}`
  return (
    <SettingCard title="Bring one back" description="On a new server with forkrail on it, or on this one, as root. It takes the newest, or the one that --name names, and asks for the access key and the recovery key.">
      <div className="rounded-xl border bg-muted/40 px-4 py-2.5">
        <Copyable text={command} display={<span className="whitespace-normal [overflow-wrap:anywhere]">{command}</span>} className="w-full justify-between" />
      </div>
      <ul className="mt-5 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {kept.map((name) => {
          const at = backupTime(name)
          return (
            <li key={name} className="min-w-0">
              <span className="tnum">{at === null ? name : dateTime(at)}</span>
              <Copyable text={name} className="flex text-muted-foreground" />
            </li>
          )
        })}
      </ul>
    </SettingCard>
  )
}
