import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { CircleCheck, CircleX, Loader2, Send } from 'lucide-react'
import { toast } from 'sonner'

import { Segmented } from '#/components/common'
import { SaveButton, SettingCard } from '#/components/settings'
import { SettingsSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { q, saveEmailConfig, sendTestEmail } from '#/lib/api'
import { ago, dateTime, useNow } from '#/lib/format'
import { type EmailConfig, type EmailMode, type SmtpSecurity, checkEmailInput, cleanEmail } from '#/lib/notify'
import { cn } from '#/lib/utils'

/** Team Settings → Email: how the install sends its email, if at all. An owner's. */
export const Route = createFileRoute('/_app/settings/email')({
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Email – orbit' }] }),
  component: EmailPage,
})

type ServerEmailMode = Exclude<EmailMode, 'ses'>

const MODES: { value: ServerEmailMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'smtp', label: 'SMTP' },
]

function EmailPage() {
  const { t: tr } = useTranslation()
  const role = useSuspenseQuery(q.shell()).data.user.role
  if (role !== 'Owner') {
    return (
      <SettingCard
        title={tr('settings.email')}
        description={tr('settings.serverEmailOwnerDesc')}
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
      <TestCard config={c} />
    </div>
  )
}

/* ── how it sends ────────────────────────────────────────────── */

function SendingCard({ config, serverNow }: { config: EmailConfig; serverNow: number }) {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const now = useNow(serverNow, 60_000)
  const [mode, setMode] = useState<ServerEmailMode>(config.mode === 'smtp' ? 'smtp' : 'off')
  const [fromEmail, setFromEmail] = useState(config.fromEmail)
  const [fromName, setFromName] = useState(config.fromName)
  const [smtpHost, setSmtpHost] = useState(config.smtpHost)
  const [smtpPort, setSmtpPort] = useState(String(config.smtpPort))
  const [smtpSecurity, setSmtpSecurity] = useState<SmtpSecurity>(config.smtpSecurity)
  const [smtpUser, setSmtpUser] = useState(config.smtpUser)
  const [smtpPassword, setSmtpPassword] = useState('')
  const [busy, setBusy] = useState(false)

  const input = { mode, fromEmail, fromName, smtpHost, smtpPort: Number(smtpPort), smtpSecurity, smtpUser, smtpPassword }
  let problem: string | null = null
  try {
    checkEmailInput(input)
    if (mode === 'smtp' && !smtpUser.trim()) problem = tr('settings.smtpUsernameRequired')
    else if (mode === 'smtp' && !smtpPassword && !config.passwordSaved) problem = tr('settings.smtpPasswordRequired')
    // The saved password goes only to the server and user it was saved for (server/notifications.ts).
    else if (mode === 'smtp' && !smtpPassword && (smtpHost.trim().toLowerCase() !== config.smtpHost || Number(smtpPort) !== config.smtpPort || smtpSecurity !== config.smtpSecurity || smtpUser.trim() !== config.smtpUser)) {
      problem = tr('settings.smtpPasswordChanged')
    }
  } catch (e) {
    problem = localizeError((e as Error).message, i18n.language)
  }
  const dirty =
    mode !== config.mode ||
    (mode !== 'off' && (fromEmail.trim() !== config.fromEmail || fromName.trim() !== config.fromName)) ||
    (mode === 'smtp' && (smtpHost.trim() !== config.smtpHost || Number(smtpPort) !== config.smtpPort || smtpSecurity !== config.smtpSecurity || smtpUser.trim() !== config.smtpUser || !!smtpPassword))

  const save = async () => {
    setBusy(true)
    try {
      const saved = await saveEmailConfig({ data: input })
      client.setQueryData(q.emailConfig().queryKey, (old) => (old ? { ...old, config: saved } : old))
      void client.invalidateQueries({ queryKey: ['notify-prefs'] })
      toast.success(saved.mode === 'off' ? tr('settings.emailIsOff') : tr('settings.emailGoesOutThrough', { v0: saved.smtpHost }), {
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
      description={tr('settings.serverEmailDesc')}
      hint={dirty && problem ? <span className="text-error">{problem}</span> : config.updatedAt ? tr('settings.savedBy', { v0: config.updatedBy ?? tr('settings.someone'), v1: ago(config.updatedAt, now, i18n.language) }) : tr('settings.offUntilItSSetUp')}
      action={<SaveButton dirty={dirty && !problem} busy={busy} onClick={() => void save()} />}
    >
      <Segmented value={mode} onChange={setMode} options={MODES.map(m => m.value === 'off' ? { ...m, label: tr('settings.off') } : m)} label={tr('settings.howEmailIsSent')} />
      <form
        className="mt-5 max-w-2xl"
        onSubmit={(e) => {
          e.preventDefault()
          if (dirty && !problem && !busy) void save()
        }}
      >
        {mode === 'off' && <p className="text-sm text-muted-foreground">{tr('settings.nobodyGetsEmailNotificationsStayIn')}</p>}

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
                <Input id="smtp-port" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value.replace(/\D/g, '').slice(0, 5))} inputMode="numeric" className="tnum" aria-invalid={Number(smtpPort) < 1 || Number(smtpPort) > 65_535} />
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
              <FieldDescription className="text-xs">{tr('settings.starttlsOnPortTlsOn')}</FieldDescription>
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
        <Input id="from-name" value={fromName} onChange={(e) => onName(e.target.value)} placeholder="orbit" />
      </Field>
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
  const off = config.mode !== 'smtp'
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
                {config.mode === 'smtp' && /auth|535|credentials/i.test(result.error ?? '') && <span className="mt-1 block text-muted-foreground">{tr('settings.theSmtpServerRefusedTheUsername')}</span>}
              </>
            )}
          </p>
        </div>
      )}
    </SettingCard>
  )
}
