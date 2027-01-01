import { Trans, useTranslation } from 'react-i18next'
import { localizeError } from '#/i18n/errors'
import { accountHead } from './_app.account'
import { useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Loader2, Mail, MailCheck } from 'lucide-react'
import { toast } from 'sonner'

import { Tag } from '#/components/common'
import { SettingCard } from '#/components/settings'
import { SettingsSkeleton } from '#/components/skeletons'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Switch } from '#/components/ui/switch'
import { q, sendVerifyEmail, setNotifyChannel } from '#/lib/api'
import { ago, dateTime, useNow } from '#/lib/format'
import { type Channel, type NotifyPrefs, type NotifyType, channelOn, cleanEmail, kindsAt } from '#/lib/notify'
import { onServer } from '#/lib/place'
import { cn } from '#/lib/utils'

/** Which notifications reach you, in the bell and by email, and the address they go to. */
export const Route = createFileRoute('/_app/account/notifications/')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.notifyPrefs())
  },
  head: ({ matches }) => accountHead(matches, 'notifications'),
  pendingComponent: () => <SettingsSkeleton />,
  component: NotificationSettings,
})

type Prefs = NotifyPrefs & { now: number }

function NotificationSettings() {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.notifyPrefs())
  if (!data.account) {
    return (
      <SettingCard
        title={t('nav.notifications')}
        description={t('account.notificationsLocal')}
        hint={t(onServer ? 'account.notificationsSignInServer' : 'account.notificationsSignInInstall')}
      />
    )
  }
  return (
    <div className="flex flex-col gap-6">
      <KindsCard prefs={data} />
      <AddressCard key={`${data.email}:${data.pending?.email ?? ''}`} prefs={data} />
    </div>
  )
}

/** The kinds × Web / Email switches. Each change is saved at once. */
function KindsCard({ prefs }: { prefs: Prefs }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const kinds = kindsAt(onServer).filter((k) => prefs.owner || !k.owners)

  const flip = async (type: NotifyType, channel: Channel, on: boolean) => {
    setBusy(`${type}:${channel}`)
    const key = q.notifyPrefs().queryKey
    const was = client.getQueryData(key)
    client.setQueryData(key, (old) => {
      if (!old) return old
      const list = new Set(old.off[type] ?? [])
      if (on) list.delete(channel)
      else list.add(channel)
      return { ...old, off: { ...old.off, [type]: [...list] } }
    })
    try {
      const saved = await setNotifyChannel({ data: { type, channel, on } })
      client.setQueryData(key, (old) => (old ? { ...old, ...saved } : old))
    } catch (e) {
      client.setQueryData(key, was)
      toast.error(t('account.notSaved'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingCard
      title={t('nav.notifications')}
      description={t('account.notificationsChannels')}
      hint={
        !prefs.teamEmail ? (
          <EmailOff owner={prefs.owner} />
        ) : prefs.email ? (
          t('account.emailGoesTo', { email: prefs.email })
        ) : (
          t('account.emailNeedsVerified')
        )
      }
    >
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">{t('account.notification')}</th>
              <th className="w-14 px-1 py-2.5 text-center font-medium sm:w-20 sm:px-3">{t('account.notificationWeb')}</th>
              <th className={cn('w-14 px-1 py-2.5 text-center font-medium sm:w-20 sm:px-3', !prefs.teamEmail && 'opacity-50')}>{t('nav.email')}</th>
            </tr>
          </thead>
          <tbody>
            {kinds.map((k) => (
              <tr key={k.type} className="border-b last:border-0">
                <td className="py-3 pr-2 pl-4 sm:pr-4">
                  <p className="font-medium">{t(`account.notifyLabel_${k.type}`, { defaultValue: k.label })}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{t(`account.notifyHint_${k.type}`, { defaultValue: k.what })}</p>
                </td>
                {(['web', 'email'] as const).map((channel) => {
                  const greyed = channel === 'email' && !prefs.teamEmail
                  return (
                    <td key={channel} className={cn('px-1 py-3 text-center sm:px-3', greyed && 'opacity-50')}>
                      <Switch
                        checked={channelOn(prefs, k.type, channel)}
                        disabled={greyed || busy === `${k.type}:${channel}`}
                        onCheckedChange={(on) => void flip(k.type, channel, on)}
                        aria-label={t(channel === 'web' ? 'account.notificationByBell' : 'account.notificationByEmail', { notification: t(`account.notifyLabel_${k.type}`, { defaultValue: k.label }) })}
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!prefs.owner && <p className="mt-3 text-xs text-muted-foreground">{t('account.ownersExtraAlerts')}</p>}
    </SettingCard>
  )
}

function EmailOff({ owner }: { owner: boolean }) {
  const { t } = useTranslation()
  return owner ? (
    <Trans
      t={t}
      i18nKey={onServer ? 'account.emailOffOwnerServer' : 'account.emailOffOwnerInstall'}
      components={{ settings: <Link to="/settings/email" className="font-medium text-foreground underline-offset-4 hover:underline" /> }}
    />
  ) : (
    t('account.emailOffMember')
  )
}

/** Your verified address, and changing it: a link goes to the new one, which counts once you open it signed in. */
function AddressCard({ prefs }: { prefs: Prefs }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const now = useNow(prefs.now, 60_000)
  const [editing, setEditing] = useState(!prefs.email && !prefs.pending)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const email = cleanEmail(typed)
  const invalid = !!typed.trim() && !email
  const off = !prefs.teamEmail

  const send = async (to: string) => {
    setBusy(true)
    try {
      const r = await sendVerifyEmail({ data: { email: to } })
      toast.success(t('account.emailLinkSent', { email: r.email }), { description: t('account.emailLinkSentHint') })
      setTyped('')
      setEditing(false)
      await client.invalidateQueries({ queryKey: ['notify-prefs'] })
    } catch (e) {
      toast.error(t('account.emailNotSent'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title={t('account.emailAddress')}
      description={t('account.emailAddressHint')}
      hint={off ? <EmailOff owner={prefs.owner} /> : undefined}
    >
      <div className={cn('flex max-w-2xl flex-col gap-3', off && 'opacity-60')}>
        {prefs.email && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3">
            <MailCheck className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <span className="truncate">{prefs.email}</span>
                <Tag tone="success">{t('account.emailVerifiedTag')}</Tag>
              </p>
              {prefs.emailVerifiedAt && (
                <p className="mt-0.5 text-xs text-muted-foreground" title={dateTime(prefs.emailVerifiedAt, i18n.language)}>
                  {t('account.emailVerifiedAt', { when: ago(prefs.emailVerifiedAt, now, i18n.language) })}
                </p>
              )}
            </div>
            {!editing && (
              <Button size="sm" variant="outline" disabled={off} onClick={() => setEditing(true)}>
                {t('account.change')}
              </Button>
            )}
          </div>
        )}

        {prefs.pending && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-signal-line bg-signal-soft px-4 py-3">
            <Mail className="size-4 shrink-0 text-signal-ink" />
            <p className="min-w-0 flex-1 text-sm">
              <Trans
                t={t}
                i18nKey="account.emailPendingLink"
                values={{ email: prefs.pending.email, expiry: dateTime(prefs.pending.expires, i18n.language) }}
                components={{ address: <span className="font-medium" /> }}
              />
            </p>
            <Button size="sm" variant="outline" disabled={off || busy} onClick={() => void send(prefs.pending!.email)}>
              {busy && <Loader2 className="animate-spin" />}
              {t('account.emailResend')}
            </Button>
          </div>
        )}

        {editing ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (email && !busy && !off) void send(email)
            }}
          >
            <Input
              type="email"
              value={typed}
              onChange={(e) => {
                e.currentTarget.setCustomValidity('')
                setTyped(e.target.value)
              }}
              onInvalid={(e) => e.currentTarget.setCustomValidity(t('account.emailInvalid'))}
              placeholder="you@example.com"
              className="min-w-0 flex-1 basis-56"
              aria-label={t('account.emailAddress')}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'notify-email-error' : undefined}
              disabled={off || busy}
              autoComplete="email"
            />
            <Button type="submit" size="sm" disabled={!email || busy || off}>
              {busy && <Loader2 className="animate-spin" />}
              {t('account.emailSendVerification')}
            </Button>
            {(prefs.email || prefs.pending) && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
                {t('account.cancel')}
              </Button>
            )}
            {invalid && <p id="notify-email-error" className="basis-full text-xs text-error">{t('account.emailInvalid')}</p>}
          </form>
        ) : (
          !prefs.email &&
          prefs.pending && (
            <Button size="sm" variant="ghost" className="self-start" disabled={off} onClick={() => setEditing(true)}>
              {t('account.emailUseAnother')}
            </Button>
          )
        )}
      </div>
    </SettingCard>
  )
}
