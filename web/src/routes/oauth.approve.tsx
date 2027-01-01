import { Trans, useTranslation } from 'react-i18next'
import { useState } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useQuery } from '#/lib/react-query'
import { Check, Loader2, MessagesSquare, TriangleAlert, X } from 'lucide-react'

import type { Locale } from '#/i18n/detect'
import createMessages from '#/i18n/modules/create.json'
import { localizeError } from '#/i18n/errors'
import { Logo } from '#/components/common'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#/components/ui/card'
import { useArmed } from '#/lib/armed'
import { decideMcpAsk, mcpAsk } from '#/lib/mcp-apps'
import type { TFunction } from 'i18next'

/*
 * What a person sees when a chat app (claude.ai, ChatGPT, …) asks to use forkrail as them
 * (server/mcp/oauth.ts): which app, where it takes them back to, and what it could do. They
 * connect it or not; either way the browser goes back to the app.
 *
 * Anyone can register an app under any name, so the title says where it goes back to, which can't
 * be made up, and the name is only what the app calls itself. Only a few sites are asked about
 * without a warning (oauth.ts KNOWN_SITES), and a no sends nobody on to any other.
 */
export const Route = createFileRoute('/oauth/approve')({
  head: ({ matches }) => ({ meta: [{ title: createMessages.oauthPageTitle[(matches[0]?.loaderData as { locale?: Locale } | undefined)?.locale === 'zh-CN' ? 1 : 0] }] }),
  validateSearch: (search: Record<string, unknown>): { ask: string } => ({ ask: typeof search.ask === 'string' ? search.ask : '' }),
  component: Approve,
})

const CAN = {
  member: 'create.oauthCanMember',
  developer: 'create.oauthCanDeveloper',
  viewer: 'create.oauthCanViewer',
} as const
const ROLE = { member: 'create.roleMember', developer: 'create.roleDeveloper', viewer: 'create.roleViewer' } as const

function Shell({ title, description, children }: { title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-canvas px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <Logo className="mb-4 size-9" />
          <CardTitle className="display text-2xl [overflow-wrap:anywhere]">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        {children && <CardContent className="flex flex-col gap-4">{children}</CardContent>}
      </Card>
    </main>
  )
}

function Problem({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rounded-lg bg-error-soft px-3 py-2.5 text-sm text-foreground ring-1 ring-error/25">
      {children}
    </p>
  )
}

function oauthError(message: string, t: TFunction, language: string) {
  switch (message) {
    case 'The app didn’t say who it is (no client_id).': return t('create.oauthMissingClient')
    case 'That app isn’t known here: its registration has ended, or its details couldn’t be read. Add Forkrail to it again.': return t('create.oauthUnknownClient')
    case 'The app didn’t say where to go back to (no redirect_uri).': return t('create.oauthMissingRedirect')
    case 'The app asked to be sent back to an address it didn’t register.': return t('create.oauthBadRedirect')
    case 'response_type: code': return t('create.oauthResponseType')
    case 'code_challenge: PKCE is required': return t('create.oauthPkce')
    case 'code_challenge_method: S256': return t('create.oauthChallengeMethod')
    case 'That app isn’t known here.': return t('create.oauthUnrecognizedApp')
  }
  const target = /^resource: this server signs in to (.+)$/.exec(message)
  return target ? t('create.oauthBadResource', { resource: target[1] }) : localizeError(message, language)
}

function Approve() {
  const { t, i18n } = useTranslation()
  const { ask } = Route.useSearch()
  const client = useQueryClient()
  const { data, isPending, error } = useQuery(mcpAsk(ask))
  const armed = useArmed()
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null)
  const [done, setDone] = useState<{ approved: boolean; to: string } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  if (isPending) {
    return (
      <Shell title={t('create.oauthTitle')}>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t('create.oauthReading')}
        </p>
      </Shell>
    )
  }
  if (error) return <Shell title={t('create.oauthTitle')} description={oauthError(error.message, t, i18n.language)} />

  const { checked, as, role, team } = data
  if (!checked.ok) {
    return (
      <Shell title={t('create.oauthCannotConnect')}>
        <Problem>{oauthError(checked.error, t, i18n.language)}</Problem>
        {checked.back && (
          <Button variant="outline" onClick={() => window.location.assign(checked.back!)}>
            {t('create.oauthBack')}
          </Button>
        )}
      </Shell>
    )
  }

  const { app } = checked
  // The title identifies the destination independently of the app’s self-reported name.
  const heading = app.kind === 'site' ? t('create.oauthConnectSite', { site: app.back }) : t(app.kind === 'local' ? 'create.oauthConnectLocal' : 'create.oauthConnectScheme')
  const warning = app.known ? null : app.kind === 'site' ? t('create.oauthWarningSite', { site: app.back }) : t('create.oauthWarningApp')

  if (done) {
    return (
      <Shell
        title={done.approved ? t('create.oauthConnected') : t('create.oauthNotConnected')}
        description={done.approved ? t('create.oauthReturning') : t('create.oauthClose')}
      >
        {done.approved ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Check className="size-4 shrink-0 text-success" />
            <span>
              <Trans i18nKey="create.oauthAccountHint" components={{ account: <Link to="/account" className="text-foreground underline underline-offset-4" /> }} />
            </span>
          </p>
        ) : (
          <Button variant="outline" onClick={() => window.location.assign(done.to)}>
            {t('create.oauthBack')}
          </Button>
        )}
      </Shell>
    )
  }

  const decide = async (approve: boolean) => {
    setBusy(approve ? 'yes' : 'no')
    setFailed(null)
    try {
      const { redirect } = await decideMcpAsk({ data: { ask, approve } })
      setDone({ approved: approve, to: redirect })
      void client.invalidateQueries({ queryKey: ['account'] })
      // Someone who said no to a stranger isn't sent on to it.
      if (approve || !warning) window.location.assign(redirect)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Shell title={heading} description={t('create.oauthRequest')}>
      <div className="rounded-xl bg-muted/60 px-4 py-3.5 ring-1 ring-border">
        <p className="flex items-center gap-2 text-sm font-medium">
          <MessagesSquare className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{app.known ? app.name : t('create.oauthAppName', { name: app.name })}</span>
        </p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          <Trans i18nKey="create.oauthDestination" components={{ destination: <span className="font-mono text-foreground [overflow-wrap:anywhere]" /> }} values={{ destination: app.back }} />
        </p>
      </div>
      {warning && (
        <p className="flex gap-2 rounded-lg bg-warning-soft px-3 py-2.5 text-sm text-foreground ring-1 ring-warning/25">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{warning}</span>
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        <Trans i18nKey="create.oauthPermission" components={{ account: <b className="font-medium text-foreground" />, team: <b className="font-medium text-foreground" /> }} values={{ account: `@${as}`, team, role: t(ROLE[role]), permissions: t(CAN[role]) }} />
      </p>
      {failed && <Problem>{oauthError(failed, t, i18n.language)}</Problem>}
      <div className="flex gap-2">
        <Button className="flex-1" disabled={busy !== null || !armed} onClick={() => decide(true)}>
          {busy === 'yes' ? <Loader2 className="animate-spin" /> : <Check />}
          {t('create.connect')}
        </Button>
        <Button variant="outline" disabled={busy !== null} onClick={() => decide(false)}>
          {busy === 'no' ? <Loader2 className="animate-spin" /> : <X />}
          {t('create.cancel')}
        </Button>
      </div>
    </Shell>
  )
}
