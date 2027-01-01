import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { useDashboard } from '#/components/agents-ui'
import { ConnectedApps } from '#/components/connected-apps'
import { Face } from '#/components/project-logo'
import { SettingCard } from '#/components/settings'
import { SettingsSkeleton } from '#/components/skeletons'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { endSessions, q, revokeTerminal, setMyPassword } from '#/lib/api'
import { loginLine } from '#/lib/agents'
import { ago, dateTime, useNow } from '#/lib/format'
import { mcpGrants } from '#/lib/mcp-apps'

/** Your own account: who you are here, and the browsers you're signed in from. */
export const Route = createFileRoute('/_app/account/')({
  validateSearch: (search: Record<string, unknown>): { error?: 'github-taken' } => (search.error === 'github-taken' ? { error: 'github-taken' } : {}),
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.account())
    void context.queryClient.prefetchQuery(mcpGrants())
  },
  pendingComponent: () => <SettingsSkeleton />,
  component: Account,
})

const ROLE = { owner: 'account.roleOwner', member: 'account.roleMember', developer: 'account.roleDeveloper', viewer: 'account.roleViewer' } as const

/** A browser and system from a user-agent string, as much as a person needs to recognise it. */
function device(agent: string | null, t: TFunction) {
  if (!agent) return t('account.aBrowser')
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : t('account.aBrowser')
  const system = /iPhone|iPad/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'macOS' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : ''
  return system ? t('account.browserOnSystem', { browser, system }) : browser
}

function Account() {
  const { t, i18n } = useTranslation()
  const { error } = Route.useSearch()
  const { data } = useSuspenseQuery(q.account())
  const dashboard = useDashboard()
  const client = useQueryClient()
  const now = useNow(data.now, 60_000)
  const [busy, setBusy] = useState<string | null>(null)
  const { viewer, sessions, terminals } = data
  const others = sessions.filter((s) => !s.current)

  const signOutTerminal = async (id: string, name: string) => {
    setBusy(id)
    try {
      await revokeTerminal({ data: { id } })
      toast.success(t('account.terminalSignedOut', { name }))
      await client.invalidateQueries({ queryKey: ['account'] })
    } catch (e) {
      toast.error(t('account.notSignedOut'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(null)
    }
  }

  const end = async (which: { id: string } | { others: true }, done: string) => {
    setBusy('id' in which ? which.id : 'others')
    try {
      await endSessions({ data: which })
      toast.success(done)
      await client.invalidateQueries({ queryKey: ['account'] })
    } catch (e) {
      toast.error(t('account.notSignedOut'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={t('account.you')}
        hint={
          viewer.via === 'github'
            ? t('account.profileGitHub')
            : viewer.via === 'link'
              ? t('account.profileLink')
              : t('account.profileLocal')
        }
      >
        <div className="flex items-center gap-4">
          <Face name={viewer.name} src={viewer.avatar} className="size-14" />
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-medium">
              <span className="truncate">{viewer.name}</span>
              <Badge variant="outline" className="font-normal">
                {t(ROLE[viewer.role])}
              </Badge>
            </p>
            {viewer.via === 'link' ? (
              data.github && (
                <a href="/auth/github?link=1&next=/account" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                  {t('account.linkGitHub')}
                </a>
              )
            ) : (
              <a href={`https://github.com/${viewer.login}`} target="_blank" rel="noreferrer" className="text-sm text-muted-foreground hover:text-foreground">
                github.com/{viewer.login}
              </a>
            )}
          </div>
        </div>
        {error && <p className="mt-4 rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">{t('account.githubTaken')}</p>}
      </SettingCard>

      {data.password && <PasswordCard password={data.password} login={viewer.login} />}

      {viewer.via !== 'local' && (
        <section className="overflow-hidden rounded-2xl bg-card shadow-card">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
            <div>
              <h2 className="title">{t('account.signedInDevices')}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t('account.browserSessionExpiry')}</p>
            </div>
            <Button size="sm" variant="outline" disabled={!others.length || busy !== null} onClick={() => end({ others: true }, t('account.otherSessionsEnded'))}>
              {busy === 'others' && <Loader2 className="animate-spin" />}
              {t('account.endOtherSessions')}
            </Button>
          </div>
          {sessions.map((s) => (
            <div key={s.id} className="flex items-center gap-3 border-b px-5 py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <span className="truncate">{device(s.agent, t)}</span>
                  {s.current && (
                    <Badge variant="secondary" className="font-normal">
                      {t('account.thisBrowser')}
                    </Badge>
                  )}
                </p>
                <p className="truncate text-xs text-muted-foreground" title={t('account.signedInAt', { when: dateTime(s.createdAt, i18n.language) })}>
                  {s.ip ? `${s.ip} · ` : ''}
                  {s.current ? t('account.sessionInUse') : t('account.lastUsed', { when: ago(s.lastSeenAt, now, i18n.language) })} · {t('account.signedInAgo', { when: ago(s.createdAt, now, i18n.language) })}
                </p>
              </div>
              {!s.current && (
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => end({ id: s.id }, t('account.browserSessionEnded'))}>
                  {busy === s.id && <Loader2 className="animate-spin" />}
                  {t('nav.signOut')}
                </Button>
              )}
            </div>
          ))}
        </section>
      )}

      {viewer.via !== 'local' && (
        <section className="overflow-hidden rounded-2xl bg-card shadow-card">
          <div className="border-b px-5 py-3.5">
            <h2 className="title">{t('account.terminals')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <Trans i18nKey="account.terminalSessionExpiry" components={{ cmd: <code className="font-mono text-[0.92em] text-foreground" /> }} />
            </p>
          </div>
          {terminals.length === 0 && (
            <p className="px-5 py-4 text-sm text-muted-foreground">
              <Trans i18nKey="account.terminalEmpty" components={{ cmd: <code className="font-mono text-[0.92em] text-foreground" /> }} values={{ command: loginLine(dashboard) }} />
            </p>
          )}
          {terminals.map((terminal) => (
            <div key={terminal.id} className="flex items-center gap-3 border-b px-5 py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-sm font-medium">{terminal.name}</p>
                <p className="truncate text-xs text-muted-foreground" title={t('account.signedInAt', { when: dateTime(terminal.createdAt, i18n.language) })}>
                  {terminal.ip ? `${terminal.ip} · ` : ''}
                  {terminal.lastUsedAt ? t('account.lastUsed', { when: ago(terminal.lastUsedAt, now, i18n.language) }) : t('account.sessionUnused')} · {t('account.signedInAgo', { when: ago(terminal.createdAt, now, i18n.language) })}
                </p>
              </div>
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => signOutTerminal(terminal.id, terminal.name)}>
                {busy === terminal.id && <Loader2 className="animate-spin" />}
                {t('nav.signOut')}
              </Button>
            </div>
          ))}
        </section>
      )}

      {viewer.via === 'github' && <ConnectedApps />}
    </div>
  )
}

/** On a server of one's own: a name and a password to sign in with, in place of a link each time. */
function PasswordCard({ password, login }: { password: { name: string | null; set: boolean; asks: boolean }; login: string }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const [name, setName] = useState(password.name ?? login)
  const [next, setNext] = useState('')
  const [old, setOld] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = name.trim() !== '' && next.length >= 10 && (!password.asks || old !== '')
  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    try {
      await setMyPassword({ data: { name, password: next, old } })
      toast.success(password.set ? t('account.passwordChanged') : t('account.passwordSet'), { description: t('account.passwordOtherSessionsEnded') })
      setNext('')
      setOld('')
      await Promise.all([client.invalidateQueries({ queryKey: ['account'] }), client.invalidateQueries({ queryKey: ['shell'] })])
    } catch (e) {
      toast.error(t('account.notSaved'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingCard
      title={password.set ? t('account.yourPassword') : t('account.choosePassword')}
      description={password.set ? t('account.passwordSignInHint') : t('account.setPasswordHint')}
      hint={t('account.passwordMinLength')}
      action={
        <Button size="sm" form="password-form" type="submit" disabled={!ready || busy}>
          {busy && <Loader2 className="animate-spin" />}
          {password.set ? t('account.changePassword') : t('account.save')}
        </Button>
      }
    >
      <form
        id="password-form"
        className="grid max-w-md gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="sign-in-name">{t('common.name')}</Label>
          <Input id="sign-in-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} />
        </div>
        {password.asks && (
          <div className="grid gap-1.5">
            <Label htmlFor="old-password">{t('account.currentPassword')}</Label>
            <Input id="old-password" type="password" value={old} onChange={(e) => setOld(e.target.value)} autoComplete="current-password" maxLength={256} />
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="new-password">{password.set ? t('account.newPassword') : t('auth.password')}</Label>
          <Input id="new-password" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" maxLength={256} />
        </div>
      </form>
    </SettingCard>
  )
}
