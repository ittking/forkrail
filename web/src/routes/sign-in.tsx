import { useTranslation } from 'react-i18next'
import { LanguagePicker } from '#/i18n/provider'
import { useEffect, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'

import { Copyable, Logo } from '#/components/common'
import { GithubMark } from '#/components/logos'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { fetchSignInWays } from '#/lib/api'

const ERRORS = ['not-member', 'denied', 'expired', 'github', 'database', 'link', 'password', 'tries'] as const
type SignInError = (typeof ERRORS)[number]
type Search = { next?: string; error?: SignInError; login?: string }

/*
 * The way in: GitHub, through the install's own GitHub App. The server's gate
 * (`src/server/auth.ts`) does the work; this page is a link to `/auth/github`
 * and what went wrong last time. A plain link, so it works before the page's
 * script loads.
 *
 * On a server of one's own there may be no GitHub App: `forkrail sign-in` there prints a link to
 * this page with a secret after its `#`, which only this page's script sees. It posts it at once.
 * An owner's link for someone they added is the same. Once anyone there has a password, the page
 * asks for a name and a password too.
 */
export const Route = createFileRoute('/sign-in')({
  head: ({ matches }) => {
    const initial = matches[0]?.loaderData as { locale?: string } | undefined
    return { meta: [{ title: (initial?.locale === 'zh-CN' ? '登录' : 'Sign in') + ' – forkrail' }] }
  },
  validateSearch: (search: Record<string, unknown>): Search => ({
    next: typeof search.next === 'string' ? search.next : undefined,
    error: ERRORS.find((e) => e === search.error),
    login: typeof search.login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(search.login) ? search.login : undefined,
  }),
  loader: () => fetchSignInWays().catch(() => ({ server: false, github: true, passwords: false })),
  component: SignIn,
})

function SignIn() {
  const { t } = useTranslation()
  const { next, error, login } = Route.useSearch()
  const { server, github, passwords } = Route.useLoaderData()
  useEffect(() => { document.title = t('auth.signIn') + ' – forkrail' }, [t])
  const form = useRef<HTMLFormElement>(null)
  const [secret, setSecret] = useState('')
  useEffect(() => {
    if (!server) return
    // Again when the link is opened in a tab that's on this page already.
    const read = () => {
      const found = /^#([0-9a-f]{64})$/.exec(location.hash)?.[1]
      if (!found) return
      history.replaceState(history.state, '', location.pathname + location.search)
      setSecret(found)
    }
    read()
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  }, [server])
  useEffect(() => {
    if (secret) form.current?.submit()
  }, [secret])
  return (
    <main className="flex min-h-svh items-center justify-center bg-canvas px-4 py-20">
      <div className="absolute right-4 top-4"><LanguagePicker /></div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <Logo className="mb-4 size-11" />
          <CardTitle className="display text-2xl">{t('auth.title')}</CardTitle>
          <CardDescription>
            {secret
              ? t('auth.signing')
              : passwords
                ? t('auth.passwordHint')
                : github
                  ? t('auth.githubHint')
                  : t('auth.serverHint')}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {server && (
            <form ref={form} method="post" action="/auth/link" className="hidden">
              <input type="hidden" name="secret" value={secret} />
            </form>
          )}
          {error && !secret && (
            <p id="sign-in-error" role="alert" className="rounded-lg bg-error-soft px-3 py-2.5 text-sm text-foreground ring-1 ring-error/25">
              {error === 'not-member'
                ? t('auth.notMember', { account: login ? '@' + login : t('auth.account') })
                : t('errors.' + error)}
            </p>
          )}
          {passwords && !secret && (
            <form method="post" action="/auth/password" className="flex flex-col gap-3">
              <input type="hidden" name="next" value={next ?? '/'} />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="name">{t('home.username')}</Label>
                <Input id="name" name="name" required autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="password">{t('auth.password')}</Label>
                <Input id="password" name="password" type="password" required autoComplete="current-password" maxLength={256} />
              </div>
              <Button type="submit" className="mt-1 w-full">
                {t('auth.signIn')}
              </Button>
            </form>
          )}
          {github && !secret && (
            <Button asChild variant={passwords ? 'outline' : 'default'} className="w-full">
              <a href={`/auth/github?next=${encodeURIComponent(next ?? '/')}`}>
                <GithubMark className="size-4" />
                {t('auth.github')}
              </a>
            </Button>
          )}
          {server && !secret && (
            <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
              <p>
                {passwords
                  ? t('auth.forgot')
                  : github
                    ? t('auth.orCommand')
                    : t('auth.command')}
              </p>
              <Copyable text="forkrail sign-in" className="text-foreground" />
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  )
}
