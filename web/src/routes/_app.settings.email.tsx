import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { CircleCheck, CircleX, ExternalLink, Loader2, Send } from 'lucide-react'
import { toast } from 'sonner'

import { Copyable, Segmented, Tag } from '#/components/common'
import { SaveButton, SettingCard } from '#/components/settings'
import { SettingsSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Skeleton } from '#/components/ui/skeleton'
import { q, saveEmailConfig, sendTestEmail, setupSes } from '#/lib/api'
import { ago, dateTime, num, useNow } from '#/lib/format'
import { type EmailConfig, type EmailMode, type SesStatus, SES_REGIONS, type SmtpSecurity, checkEmailInput, cleanEmail, emailDomain } from '#/lib/notify'
import { INSTALL, onServer } from '#/lib/place'
import { cn } from '#/lib/utils'

/** Team Settings → Email: how the install sends its email, if at all. An owner's. */
export const Route = createFileRoute('/_app/settings/email')({
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Email – forkrail' }] }),
  component: EmailPage,
})

const MODES: { value: EmailMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'ses', label: 'Amazon SES' },
  { value: 'smtp', label: 'SMTP' },
]

function EmailPage() {
  const { t: tr, i18n } = useTranslation()
  const role = useSuspenseQuery(q.shell()).data.user.role
  if (role !== 'Owner') {
    return (
      <SettingCard
        title={tr('settings.email')}
        description={tr('settings.howTheSendsItsEmailNotifications', { v0: (i18n.language === 'zh-CN' ? (onServer ? '服务器' : '系统') : INSTALL), v1: onServer ? tr('settings.offOrAnSmtpServer') : tr('settings.offAmazonSesInTheInstall') })}
        hint={tr('settings.onlyAnOwnerOfTheTeam')}
      />
    )
  }
  return <EmailSettings />
}

function EmailSettings() {
  const { data } = useSuspenseQuery(q.emailConfig())
  const c = data.config
  return (
    <div className="flex flex-col gap-6">
      <SendingCard key={c.updatedAt ?? 0} config={c} serverNow={data.now} />
      {c.mode === 'ses' && c.fromEmail && <SesCard domain={emailDomain(c.fromEmail)} />}
      <TestCard config={c} />
    </div>
  )
}

/* ── how it sends ────────────────────────────────────────────── */

function SendingCard({ config, serverNow }: { config: EmailConfig; serverNow: number }) {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const now = useNow(serverNow, 60_000)
  const [mode, setMode] = useState<EmailMode>(config.mode)
  const [fromEmail, setFromEmail] = useState(config.fromEmail)
  const [fromName, setFromName] = useState(config.fromName)
  const [sesRegion, setSesRegion] = useState(config.sesRegion)
  const [smtpHost, setSmtpHost] = useState(config.smtpHost)
  const [smtpPort, setSmtpPort] = useState(String(config.smtpPort))
  const [smtpSecurity, setSmtpSecurity] = useState<SmtpSecurity>(config.smtpSecurity)
  const [smtpUser, setSmtpUser] = useState(config.smtpUser)
  const [smtpPassword, setSmtpPassword] = useState('')
  const [busy, setBusy] = useState(false)

  const input = { mode, fromEmail, fromName, sesRegion, smtpHost, smtpPort: Number(smtpPort), smtpSecurity, smtpUser, smtpPassword }
  let problem: string | null = null
  try {
    checkEmailInput(input)
    if (mode === 'smtp' && !smtpUser.trim()) problem = "The SMTP server's username"
    else if (mode === 'smtp' && !smtpPassword && !config.passwordSaved) problem = "The SMTP server's password"
    // The saved password goes only to the server and user it was saved for (server/notifications.ts).
    else if (mode === 'smtp' && !smtpPassword && (smtpHost.trim().toLowerCase() !== config.smtpHost || Number(smtpPort) !== config.smtpPort || smtpSecurity !== config.smtpSecurity || smtpUser.trim() !== config.smtpUser)) {
      problem = "The SMTP server's password, again for a new server or user"
    }
  } catch (e) {
    problem = localizeError((e as Error).message, i18n.language)
  }
  const dirty =
    mode !== config.mode ||
    (mode !== 'off' && (fromEmail.trim() !== config.fromEmail || fromName.trim() !== config.fromName)) ||
    (mode === 'ses' && sesRegion !== config.sesRegion) ||
    (mode === 'smtp' && (smtpHost.trim() !== config.smtpHost || Number(smtpPort) !== config.smtpPort || smtpSecurity !== config.smtpSecurity || smtpUser.trim() !== config.smtpUser || !!smtpPassword))

  const save = async () => {
    setBusy(true)
    try {
      const saved = await saveEmailConfig({ data: input })
      client.setQueryData(q.emailConfig().queryKey, (old) => (old ? { ...old, config: saved } : old))
      void client.invalidateQueries({ queryKey: ['notify-prefs'] })
      toast.success(saved.mode === 'off' ? tr('settings.emailIsOff') : tr('settings.emailGoesOutThrough', { v0: saved.mode === 'ses' ? 'Amazon SES' : saved.smtpHost }), {
        description: saved.mode === 'off' ? tr('settings.notificationsStayInTheBell') : tr('settings.sendATestEmailToSee'),
      })
      setSmtpPassword('')
    } catch (e) {
      toast.error(tr('settings.notSaved'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  /** STARTTLS goes with 587 and TLS with 465: choosing one moves the port when it was the other's. */
  const security = (s: SmtpSecurity) => {
    setSmtpSecurity(s)
    if (s === 'tls' && smtpPort === '587') setSmtpPort('465')
    if (s === 'starttls' && smtpPort === '465') setSmtpPort('587')
  }

  return (
    <SettingCard
      title={tr('settings.sendingEmail')}
      description={tr('settings.howTheSendsNotificationsAndThe', { v0: (i18n.language === 'zh-CN' ? (onServer ? '服务器' : '系统') : INSTALL), v1: onServer ? tr('settings.yourOwnProvider') : tr('settings.yourOwnAwsAccountOrYour') })}
      hint={dirty && problem ? <span className="text-error">{localizeError(problem, i18n.language)}</span> : config.updatedAt ? tr('settings.savedBy', { v0: config.updatedBy ?? tr('settings.someone'), v1: ago(config.updatedAt, now, i18n.language) }) : tr('settings.offUntilItSSetUp')}
      action={<SaveButton dirty={dirty && !problem} busy={busy} onClick={() => void save()} />}
    >
      <Segmented value={mode} onChange={setMode} options={MODES.filter((m) => !onServer || m.value !== 'ses').map(m => m.value === 'off' ? { ...m, label: tr('settings.off') } : m)} label={tr('settings.howEmailIsSent')} />
      <form
        className="mt-5 max-w-2xl"
        onSubmit={(e) => {
          e.preventDefault()
          if (dirty && !problem && !busy) void save()
        }}
      >
        {mode === 'off' && <p className="text-sm text-muted-foreground">{tr('settings.nobodyGetsEmailNotificationsStayIn')}</p>}

        {mode === 'ses' && (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">{tr('settings.sendsThroughAmazonSesInThis')}</p>
            <FromFields fromEmail={fromEmail} fromName={fromName} onEmail={setFromEmail} onName={setFromName} />
            <Field className="max-w-xs">
              <FieldLabel htmlFor="ses-region">{tr('settings.region')}</FieldLabel>
              <Select value={sesRegion} onValueChange={setSesRegion}>
                <SelectTrigger id="ses-region" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SES_REGIONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      <span className="font-mono text-xs">{r}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription className="text-xs">{tr('settings.whereSesSendsFromItsIdentities')}</FieldDescription>
            </Field>
          </div>
        )}

        {mode === 'smtp' && (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">{tr('settings.anyProviderThatTakesSmtpResend')}</p>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
              <Field>
                <FieldLabel htmlFor="smtp-host">{tr('settings.host')}</FieldLabel>
                <Input id="smtp-host" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="smtp.resend.com" autoComplete="off" spellCheck={false} className="font-mono text-xs" />
              </Field>
              <Field>
                <FieldLabel htmlFor="smtp-port">{tr('settings.port')}</FieldLabel>
                <Input id="smtp-port" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value.replace(/\D/g, '').slice(0, 5))} inputMode="numeric" className="tnum" aria-invalid={smtpPort === '25'} />
              </Field>
            </div>
            <Field>
              <FieldLabel>{tr('settings.security')}</FieldLabel>
              <div>
                <Segmented
                  value={smtpSecurity}
                  onChange={security}
                  label={tr('settings.connectionSecurity')}
                  options={[
                    { value: 'starttls', label: 'STARTTLS' },
                    { value: 'tls', label: 'TLS' },
                  ]}
                />
              </div>
              <FieldDescription className="text-xs">{tr('settings.starttlsOnPortTlsOn')} {onServer ? tr('settings.manyCloudsBlockPort') : tr('settings.portIsBlockedOnAwsLambda')}</FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="smtp-user">{tr('settings.username')}</FieldLabel>
                <Input id="smtp-user" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} autoComplete="off" spellCheck={false} />
              </Field>
              <Field>
                <FieldLabel htmlFor="smtp-password">{tr('settings.password')}</FieldLabel>
                <Input
                  id="smtp-password"
                  type="password"
                  value={smtpPassword}
                  onChange={(e) => setSmtpPassword(e.target.value)}
                  placeholder={config.passwordSaved ? tr('settings.savedTypeToReplaceIt') : tr('settings.theSmtpPasswordOrApiKey')}
                  autoComplete="new-password"
                />
                <FieldDescription className="text-xs">
                  {config.passwordSaved ? tr('settings.passwordSavedLeaveItEmptyTo') : ''}{tr('settings.keptEncryptedOnlyTheSenderCan')}
                </FieldDescription>
              </Field>
            </div>
            <FromFields fromEmail={fromEmail} fromName={fromName} onEmail={setFromEmail} onName={setFromName} />
          </div>
        )}
      </form>
    </SettingCard>
  )
}

function FromFields({ fromEmail, fromName, onEmail, onName }: { fromEmail: string; fromName: string; onEmail: (v: string) => void; onName: (v: string) => void }) {
  const { t: tr } = useTranslation()
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field>
        <FieldLabel htmlFor="from-email">{tr('settings.fromAddress')}</FieldLabel>
        <Input id="from-email" type="email" value={fromEmail} onChange={(e) => onEmail(e.target.value)} placeholder="notifications@example.com" aria-invalid={!!fromEmail.trim() && !cleanEmail(fromEmail)} />
      </Field>
      <Field>
        <FieldLabel htmlFor="from-name">{tr('settings.fromName')}</FieldLabel>
        <Input id="from-name" value={fromName} onChange={(e) => onName(e.target.value)} placeholder="forkrail" />
      </Field>
    </div>
  )
}

/* ── SES for the From address's domain ───────────────────────── */

const DKIM_TONE: Record<string, 'success' | 'warning' | 'error' | 'plain'> = { SUCCESS: 'success', PENDING: 'warning', FAILED: 'error', TEMPORARY_FAILURE: 'warning', NOT_STARTED: 'plain' }
const DKIM_WORDS: Record<string, string> = { SUCCESS: 'settings.verified', PENDING: 'settings.waitingForDns', FAILED: 'settings.failed', TEMPORARY_FAILURE: 'settings.retrying', NOT_STARTED: 'settings.notStarted' }

function SesCard({ domain }: { domain: string }) {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const { data, error, isPending, refetch, isFetching } = useQuery(q.sesStatus(domain))
  const [settingUp, setSettingUp] = useState(false)

  const setUp = async () => {
    setSettingUp(true)
    try {
      await setupSes({ data: { domain } })
      await client.invalidateQueries({ queryKey: ['ses-status', domain] })
      toast.success(tr('settings.isSetUpInSes', { v0: domain }), { description: tr('settings.addItsThreeDkimRecordsAt') })
    } catch (e) {
      toast.error(tr('settings.wasnTSetUp', { v0: domain }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSettingUp(false)
    }
  }

  return (
    <SettingCard
      title={`Amazon SES: ${domain}`}
      description={tr('settings.sesSendsOnlyFromADomain')}
      action={
        <Button size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          {isFetching && <Loader2 className="animate-spin" />}
          {tr('settings.checkAgain')}
        </Button>
      }
      hint={data ? tr('settings.region107', { v0: data.region }) : undefined}
    >
      {error ? (
        <p className="rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">{localizeError((error as Error).message, i18n.language)}</p>
      ) : isPending || !data ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-4 w-64 opacity-60" />
        </div>
      ) : (
        <SesDetails status={data} domain={domain} settingUp={settingUp} onSetUp={() => void setUp()} />
      )}
    </SettingCard>
  )
}

function SesDetails({ status, domain, settingUp, onSetUp }: { status: SesStatus; domain: string; settingUp: boolean; onSetUp: () => void }) {
  const { t: tr } = useTranslation()
  const id = status.identity
  const a = status.account
  const consoleUrl = `https://console.aws.amazon.com/ses/home?region=${status.region}#/account`
  return (
    <div className="flex flex-col gap-5">
      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs font-medium text-muted-foreground">{tr('settings.domain')}</dt>
          <dd className="mt-1">{id ? <Tag tone={id.verified ? 'success' : 'warning'}>{id.verified ? tr('settings.verified') : tr('settings.notVerifiedYet')}</Tag> : <Tag>{tr('settings.notSetUp')}</Tag>}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">DKIM</dt>
          <dd className="mt-1">{id ? <Tag tone={DKIM_TONE[id.dkimStatus] ?? 'plain'}>{DKIM_WORDS[id.dkimStatus] ? tr(DKIM_WORDS[id.dkimStatus]) : id.dkimStatus}</Tag> : '—'}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">{tr('settings.sending')}</dt>
          <dd className="mt-1 text-sm">
            <Tag tone={a.production ? 'success' : 'warning'}>{a.production ? tr('settings.productionAccess') : tr('settings.sandbox')}</Tag>
            <span className="mt-1 block text-xs text-muted-foreground">
              <span className="tnum">{num(a.sent24h)}</span> {tr('settings.of')} <span className="tnum">{num(a.max24h)}</span> {tr('settings.inHours')} {num(a.maxPerSecond)} {tr('settings.aSecond')}
            </span>
          </dd>
        </div>
      </dl>

      {!id && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{tr('settings.sesDoesnTKnow')} {domain} {tr('settings.yetSettingItUpMakesIt')}</p>
          <Button size="sm" disabled={settingUp} onClick={onSetUp}>
            {settingUp && <Loader2 className="animate-spin" />}
            {tr('settings.setUp')} {domain} {tr('settings.inSes')}
          </Button>
        </div>
      )}

      {id && id.tokens.length > 0 && id.dkimStatus !== 'SUCCESS' && (
        <div>
          <p className="mb-2 text-sm">{tr('settings.addTheseThreeRecordsAt')} {domain}{tr('settings.sDnsHostSesChecksThem')}</p>
          <div className="scroll-thin overflow-x-auto rounded-xl border">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="px-4 py-2 font-medium">{tr('settings.type')}</th>
                  <th className="px-3 py-2 font-medium">{tr('settings.name')}</th>
                  <th className="px-3 py-2 pr-4 font-medium">{tr('settings.value')}</th>
                </tr>
              </thead>
              <tbody>
                {id.tokens.map((t) => (
                  <tr key={t} className="border-b last:border-0">
                    <td className="px-4 py-2 font-mono">CNAME</td>
                    <td className="px-3 py-2">
                      <Copyable text={`${t}._domainkey.${domain}`} />
                    </td>
                    <td className="px-3 py-2 pr-4">
                      <Copyable text={`${t}.dkim.amazonses.com`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!a.production && (
        <div className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm">
          <p>
            {tr('settings.thisAwsAccountIsInSes')} {status.region}{tr('settings.untilAwsGrantsProductionAccessSes')} {num(a.max24h)} {tr('settings.emailsADay')}
          </p>
          <a href={consoleUrl} target="_blank" rel="noreferrer" className="mt-1.5 inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
            {tr('settings.requestProductionAccessInTheAws')}
            <ExternalLink className="size-3.5" />
          </a>
        </div>
      )}
    </div>
  )
}

/* ── a test ──────────────────────────────────────────────────── */

function TestCard({ config }: { config: EmailConfig }) {
  const { t: tr, i18n } = useTranslation()
  const { data: prefs } = useQuery(q.notifyPrefs())
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; to: string; error?: string; at: number } | null>(null)
  const typed = to.trim()
  const valid = !typed || !!cleanEmail(typed)
  const off = config.mode === 'off'
  const mine = prefs?.email ?? null

  const send = async () => {
    setBusy(true)
    try {
      const r = await sendTestEmail({ data: { to: typed || undefined } })
      setResult(r.ok ? { ok: true, to: r.to, at: Date.now() } : { ok: false, to: r.to, error: r.error, at: Date.now() })
    } catch (e) {
      setResult({ ok: false, to: typed || mine || '', error: localizeError((e as Error).message, i18n.language), at: Date.now() })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title={tr('settings.sendATestEmail')}
      description={tr('settings.oneEmailSentTheWayNotifications')}
      hint={off ? tr('settings.turnEmailOnAboveFirst') : mine ? tr('settings.leftEmptyItGoesToYour', { v0: mine }) : tr('settings.typeAnAddressOrVerifyYour')}
    >
      <form
        className="flex max-w-2xl flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!off && valid && (typed || mine) && !busy) void send()
        }}
      >
        <Input type="email" value={to} onChange={(e) => setTo(e.target.value)} placeholder={mine ?? 'you@example.com'} className="min-w-0 flex-1 basis-56" aria-label={tr('settings.sendTheTestTo')} aria-invalid={!valid} disabled={off} />
        <Button type="submit" size="sm" variant="outline" disabled={off || !valid || (!typed && !mine) || busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Send />}
          {tr('settings.sendTestEmail')}
        </Button>
      </form>
      {result && (
        <div className={cn('mt-3 flex max-w-2xl items-start gap-2.5 rounded-xl border px-4 py-3 text-sm', result.ok ? 'border-success/25 bg-success-soft' : 'border-error/25 bg-error-soft')}>
          {result.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-error" />}
          <p className="min-w-0 break-words" title={dateTime(result.at, i18n.language)}>
            {result.ok ? (
              <>{tr('settings.sentTo')} {result.to}{tr('settings.itShouldArriveWithinAMinute')}</>
            ) : (
              <>
                {tr('settings.notSent')}{result.to ? tr('settings.to', { v0: result.to }) : ''}: {localizeError(result.error ?? "", i18n.language)}
                {config.mode === 'ses' && /not verified/i.test(result.error ?? '') && (
                  <span className="mt-1 block text-muted-foreground">{tr('settings.inItsSandboxSesSendsOnly')}</span>
                )}
                {config.mode === 'smtp' && /auth|535|credentials/i.test(result.error ?? '') && <span className="mt-1 block text-muted-foreground">{tr('settings.theSmtpServerRefusedTheUsername')}</span>}
              </>
            )}
          </p>
        </div>
      )}
    </SettingCard>
  )
}
