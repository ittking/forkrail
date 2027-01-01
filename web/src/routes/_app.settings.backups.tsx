import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { createFileRoute, useLoaderData } from '@tanstack/react-router'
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
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Backups – orbit' }] }),
  component: BackupsPage,
})


function BackupsPage() {
  const { t: tr } = useTranslation()
  const local = useLoaderData({ from: '__root__' })?.localConsole
  const role = useSuspenseQuery(q.shell()).data.user.role
  if (role !== 'Owner') return <SettingCard title={tr('settings.backups')} description={tr('settings.allOfThisServerEncryptedTo')} hint={tr('settings.onlyAnOwnerOfTheTeam')} />
  if (local) return <LocalBackupStatus />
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
  const { t: tr } = useTranslation()
  return (
    <SettingCard
      title={tr('settings.yourRecoveryKey')}
      description={tr('settings.itOpensTheBackupsKeepIt')}
      hint={tr('settings.changingWhereBackupsGoMakesA')}
      action={
        <Button size="sm" onClick={onDone}>
          {tr('settings.iVeSavedIt')}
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
  const { t: tr, i18n } = useTranslation()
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
    problem = localizeError((e as Error).message, i18n.language)
  }
  const started = !!(endpoint || bucket || keyId || key)

  const save = async () => {
    setBusy(true)
    try {
      const { recovery } = await saveBackups({ data: input })
      await client.invalidateQueries({ queryKey: ['backups'] })
      onSaved(recovery)
    } catch (e) {
      toast.error(tr('settings.backupsWerenTTurnedOn'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title={tr('settings.backups')}
      description={tr('settings.allOfThisServerEncryptedTo')}
      hint={started && problem ? <span className="text-error">{localizeError(problem, i18n.language)}</span> : tr('settings.aSmallFileIsWrittenThere')}
      action={
        <div className="flex gap-2">
          {onCancel && (
            <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
              {tr('settings.cancel')}
            </Button>
          )}
          <Button size="sm" disabled={!!problem || busy} onClick={() => void save()}>
            {busy && <Loader2 className="animate-spin" />}
            {was ? tr('settings.save') : tr('settings.turnOnBackups')}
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
          <FieldLabel htmlFor="backup-endpoint">{tr('settings.storageAddress')}</FieldLabel>
          <Input id="backup-endpoint" value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="https://ACCOUNT.r2.cloudflarestorage.com" autoComplete="off" spellCheck={false} className="font-mono text-xs" />
          <FieldDescription className="text-xs">{tr('settings.anyStorageThatSpeaksSCloudflare')}</FieldDescription>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="backup-bucket">{tr('settings.bucket')}</FieldLabel>
            <Input id="backup-bucket" value={bucket} onChange={(e) => setBucket(e.target.value)} placeholder="my-backups" autoComplete="off" spellCheck={false} />
          </Field>
          <Field>
            <FieldLabel htmlFor="backup-region">{tr('settings.region')}</FieldLabel>
            <Input id="backup-region" value={region} onChange={(e) => setRegion(e.target.value)} placeholder={endpoint ? 'auto' : 'us-east-1'} autoComplete="off" spellCheck={false} />
          </Field>
          <Field>
            <FieldLabel htmlFor="backup-key-id">{tr('settings.accessKeyId')}</FieldLabel>
            <Input id="backup-key-id" value={keyId} onChange={(e) => setKeyId(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
          <Field>
            <FieldLabel htmlFor="backup-key">{tr('settings.secretAccessKey')}</FieldLabel>
            <Input id="backup-key" type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="new-password" />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">{tr('settings.useAKeyOfItsOwn')}</p>
      </form>
    </SettingCard>
  )
}

/* ── how they go ─────────────────────────────────────────────── */

function StateCard({ backups, working, serverNow, onChange }: { backups: Backups; working: boolean; serverNow: number; onChange: () => void }) {
  const { t: tr, i18n } = useTranslation()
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
      toast.error(trouble, { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title={tr('settings.backups')}
      description={tr('settings.allOfThisServerEncryptedTo')}
      hint={tr('settings.eachNightAtUtcThoseOf')}
      action={
        <div className="flex flex-wrap gap-2">
          {sure ? (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setSure(false)}>
                {tr('settings.keepThemOn')}
              </Button>
              <Button size="sm" variant="destructive" disabled={busy} onClick={() => void act(async () => backupsOff(), tr('settings.backupsWerenTTurnedOff'))}>
                {tr('settings.turnOff')}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setSure(true)}>
                {tr('settings.turnOff')}
              </Button>
              <Button size="sm" variant="outline" disabled={busy || working} onClick={onChange}>
                {tr('settings.change')}
              </Button>
              <Button size="sm" disabled={busy || working} onClick={() => void act(async () => backupNow(), tr('settings.noBackupWasStarted'))}>
                {working && <Loader2 className="animate-spin" />}
                {working ? tr('settings.backingUp') : tr('settings.backUpNow')}
              </Button>
            </>
          )}
        </div>
      }
    >
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">{tr('settings.bucket')}</dt>
          <dd className="mt-1 truncate text-sm" title={`${place?.bucket}/${place?.folder}`}>
            {place?.bucket}
            <span className="mt-1 block truncate text-xs text-muted-foreground">{place?.endpoint ? place.endpoint.replace(/^https?:\/\//, '') : `Amazon S3, ${place?.region}`}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">{tr('settings.lastBackup')}</dt>
          <dd className="mt-1 text-sm">
            {last ? (
              <>
                <span title={dateTime(last.at * 1000, i18n.language)}>{ago(last.at * 1000, now, i18n.language)}</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {tr('settings.backupSize', { size: bytes(last.bytes), files: num(last.files) })}
                  {last.disks ? tr('settings.backupDisks', { count: last.disks }) : null}
                  {tr('settings.backupSent', { bytes: bytes(last.sent), duration: duration(Math.max(1, Math.round(last.took_ms / 1000))) })}
                </span>
              </>
            ) : working ? (
              tr('settings.theFirstOneIsBeingMade')
            ) : (
              <>
                {tr('settings.noneYet')}
                {from && (
                  <span className="mt-1 block text-xs text-muted-foreground" title={from.folder ? tr('settings.thoseFromBeforeAreIn', { v0: place?.bucket, v1: from.folder }) : undefined}>
                    {tr('settings.thisServerWasBroughtBackFrom')} {dateTime(from.made * 1000, i18n.language)}
                  </span>
                )}
              </>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">{tr('settings.canItBeBroughtBack')}</dt>
          <dd className="mt-1 text-sm">
            {tested ? <Tag tone={tested.why ? 'error' : 'success'}>{tested.why ? tr('settings.no') : tr('settings.yes')}</Tag> : '—'}
            <span className="mt-1 block text-xs text-muted-foreground">{tested ? tr('settings.triedAndAgainEachWeek', { v0: ago(tested.at * 1000, now, i18n.language) }) : tr('settings.triedWithTheFirstOneThen')}</span>
          </dd>
        </div>
      </dl>
      {!failed && !!last?.without?.length && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-error/25 bg-error-soft px-4 py-3 text-sm">
          <CircleX className="mt-0.5 size-4 shrink-0 text-error" />
          <p className="min-w-0 break-words">{tr('settings.theLastBackupIsMissing')} {last.without.length === 1 ? tr('settings.oneProjectSDisk') : tr('settings.projectsDisks', { v0: last.without.length })}. {last.without.join('; ')}</p>
        </div>
      )}
      {(failed ?? tested?.why) && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-error/25 bg-error-soft px-4 py-3 text-sm">
          <CircleX className="mt-0.5 size-4 shrink-0 text-error" />
          <p className="min-w-0 break-words">{failed ? tr('settings.theNewestTryFailed', { v0: ago(failed.at * 1000, now, i18n.language), v1: localizeError(failed.why, i18n.language) }) : tested?.why}</p>
        </div>
      )}
      {sure && <p className="mt-5 text-sm">{tr('settings.noMoreAreMadeAndThose')}</p>}
    </SettingCard>
  )
}

/* ── those that are there ────────────────────────────────────── */

function KeptCard({ backups }: { backups: Backups }) {
  const { t: tr, i18n } = useTranslation()
  const { place, kept } = backups
  const command = `sudo orbit server restore --from ${place?.bucket}/${place?.folder}${place?.endpoint ? ` --endpoint ${place.endpoint}` : ''}${place && place.region !== 'auto' ? ` --bucket-region ${place.region}` : ''}`
  return (
    <SettingCard title={tr('settings.bringOneBack')} description={tr('settings.onANewServerWithOrbit')}>
      <div className="rounded-xl border bg-muted/40 px-4 py-2.5">
        <Copyable text={command} display={<span className="whitespace-normal [overflow-wrap:anywhere]">{command}</span>} className="w-full justify-between" />
      </div>
      <ul className="mt-5 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {kept.map((name) => {
          const at = backupTime(name)
          return (
            <li key={name} className="min-w-0">
              <span className="tnum">{at === null ? name : dateTime(at, i18n.language)}</span>
              <Copyable text={name} className="flex text-muted-foreground" />
            </li>
          )
        })}
      </ul>
    </SettingCard>
  )
}

function LocalBackupStatus() {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  return (
    <SettingCard
      title={zh ? '本地数据与备份' : 'Local data and backups'}
      description={zh ? '本机使用持久化 SQLite 存储，未启用自动备份。' : 'This local console uses persistent SQLite storage. Automatic backups are disabled.'}
      hint={zh ? '备份文件包含密钥，请加密保存。' : 'Encrypt the backup because it includes keys.'}
    >
      <p className="text-sm">{zh ? '手动备份前先停止本地预览，再完整复制以下目录。' : 'Stop the local preview before copying this entire directory.'}</p>
      <code className="mt-3 block break-all rounded-lg bg-muted p-3 text-sm">~/.config/orbit-local/</code>
    </SettingCard>
  )
}
