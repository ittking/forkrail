import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { Check, Loader2, SquareTerminal, X } from 'lucide-react'

import type { Locale } from '#/i18n/detect'
import createMessages from '#/i18n/modules/create.json'
import { localizeError } from '#/i18n/errors'
import { Logo } from '#/components/common'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { decideCliLogin, q } from '#/lib/api'
import { useArmed } from '#/lib/armed'

type Search = { code?: string }

/*
 * Where `forkrail login` sends its person: the terminal shows a code and opens
 * this page at it, and whoever is signed in here says whether that terminal may
 * act as them (server/tokens.ts). Behind the sign-in like every page, so someone
 * not signed in passes through GitHub first and lands back here.
 */
export const Route = createFileRoute('/cli/login')({
  head: ({ matches }) => ({ meta: [{ title: createMessages.cliPageTitle[(matches[0]?.loaderData as { locale?: Locale } | undefined)?.locale === 'zh-CN' ? 1 : 0] }] }),
  validateSearch: (search: Record<string, unknown>): Search => ({ code: typeof search.code === 'string' ? search.code.slice(0, 40) : undefined }),
  component: CliLogin,
})

const ROLE = { owner: 'create.roleOwner', member: 'create.roleMember', developer: 'create.roleDeveloper', viewer: 'create.roleViewer' } as const
const CAN = {
  owner: 'create.cliCanDeploy',
  member: 'create.cliCanDeploy',
  developer: 'create.cliCanPreview',
  viewer: 'create.cliCanRead',
} as const

function Shell({ title, description, children }: { title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-canvas px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <Logo className="mb-4 size-9" />
          <CardTitle className="display text-2xl">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        {children && <CardContent className="flex flex-col gap-4">{children}</CardContent>}
      </Card>
    </main>
  )
}

/** No code in the address: type the one the terminal shows. */
function AskCode({ wrong }: { wrong?: boolean }) {
  const { t } = useTranslation()
  const navigate = Route.useNavigate()
  const [typed, setTyped] = useState('')
  return (
    <Shell title={t('create.cliTitle')} description={t('create.cliGetCode')}>
      {wrong && (
        <p role="alert" className="rounded-lg bg-error-soft px-3 py-2.5 text-sm text-foreground ring-1 ring-error/25">
          <Trans i18nKey="create.cliCodeInvalid" components={{ command: <code className="font-mono" /> }} />
        </p>
      )}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (typed.trim()) void navigate({ search: { code: typed.trim() } })
        }}
      >
        <Input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="BCDF-GHJK" aria-label={t('create.cliCodeLabel')} className="font-mono tracking-widest uppercase" maxLength={12} />
        <Button type="submit" disabled={!typed.trim()}>
          {t('create.continue')}
        </Button>
      </form>
    </Shell>
  )
}

function CliLogin() {
  const { code } = Route.useSearch()
  if (!code) return <AskCode />
  return <Decide code={code} />
}

function loginError(message: string, t: TFunction, language: string) {
  if (message === "This dashboard is running without sign-in, so there's no account for a terminal to sign in as.") return t('create.cliNoAccount')
  if (message === 'That code isn’t waiting any more. Run `forkrail login` again.') return t('create.cliExpired')
  return localizeError(message, language)
}

function Decide({ code }: { code: string }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const { data, isPending, error } = useQuery(q.cliLogin(code))
  const armed = useArmed()
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null)
  const [done, setDone] = useState<'yes' | 'no' | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  if (isPending) {
    return (
      <Shell title={t('create.cliTitle')}>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t('create.cliLooking')}
        </p>
      </Shell>
    )
  }
  if (error) return <Shell title={t('create.cliTitle')} description={loginError(error.message, t, i18n.language)} />

  const login = data.login
  const state = done ?? (login?.state === 'approved' ? 'yes' : login?.state === 'denied' ? 'no' : null)
  if (state === 'yes') {
    return (
      <Shell title={t('create.cliSignedIn')} description={t('create.cliSignedInInfo')}>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Check className="size-4 text-success" />
          <Trans i18nKey="create.cliAccountHint" components={{ account: <Link to="/account" className="text-foreground underline underline-offset-4" /> }} />
        </p>
      </Shell>
    )
  }
  if (state === 'no') return <Shell title={t('create.refused')} description={t('create.cliDenied')} />
  if (!login) return <AskCode wrong />

  const decide = async (approve: boolean) => {
    setBusy(approve ? 'yes' : 'no')
    setFailed(null)
    try {
      await decideCliLogin({ data: { code: login.code, approve } })
      setDone(approve ? 'yes' : 'no')
      void client.invalidateQueries({ queryKey: ['account'] })
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Shell title={t('create.cliAllowTitle')} description={t('create.cliAllowInfo')}>
      <div className="rounded-xl bg-muted/60 px-4 py-3.5 ring-1 ring-border">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <SquareTerminal className="size-4" />
          <span className="truncate font-mono text-foreground">{login.name}</span>
          {login.ip && <span className="shrink-0">· {login.ip}</span>}
        </p>
        <p id="cli-code" className="display mt-2 font-mono text-3xl tracking-[0.18em]">
          {login.code}
        </p>
      </div>
      <p className="text-sm text-muted-foreground">
        <Trans i18nKey="create.cliPermission" components={{ terminal: <b className="font-medium text-foreground" />, account: <b className="font-medium text-foreground" /> }} values={{ account: `@${login.as}`, role: t(ROLE[login.role]), permissions: t(CAN[login.role]) }} />
      </p>
      {failed && (
        <p role="alert" className="rounded-lg bg-error-soft px-3 py-2.5 text-sm text-foreground ring-1 ring-error/25">
          {loginError(failed, t, i18n.language)}
        </p>
      )}
      <div className="flex gap-2">
        <Button className="flex-1" disabled={busy !== null || !armed} onClick={() => decide(true)}>
          {busy === 'yes' ? <Loader2 className="animate-spin" /> : <Check />}
          {t('create.cliYes')}
        </Button>
        <Button variant="outline" disabled={busy !== null} onClick={() => decide(false)}>
          {busy === 'no' ? <Loader2 className="animate-spin" /> : <X />}
          {t('create.no')}
        </Button>
      </div>
    </Shell>
  )
}
