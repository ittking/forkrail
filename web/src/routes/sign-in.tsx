import { useEffect, useRef, useState, type ReactNode } from 'react'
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
  head: () => ({ meta: [{ title: 'Sign in – forkrail' }] }),
  validateSearch: (search: Record<string, unknown>): Search => ({
    next: typeof search.next === 'string' ? search.next : undefined,
    error: ERRORS.find((e) => e === search.error),
    login: typeof search.login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(search.login) ? search.login : undefined,
  }),
  loader: () => fetchSignInWays().catch(() => ({ server: false, github: true, passwords: false })),
  component: SignIn,
})

function message(error: SignInError, login?: string): ReactNode {
  switch (error) {
    case 'not-member':
      return (
        <>
          {login ? <b className="font-semibold">@{login}</b> : 'That GitHub account'} isn’t a member of this team. Ask one of its owners to add {login ? 'it' : 'your account'} under Settings → Members, then sign in again. If
          you meant another account, switch on github.com first.
        </>
      )
    case 'denied':
      return 'The sign-in was cancelled on GitHub.'
    case 'expired':
      return 'That sign-in took too long, or began in another browser. Try again.'
    case 'github':
      return 'GitHub didn’t complete the sign-in. Try again in a moment.'
    case 'database':
      return 'The dashboard can’t reach its database right now, so nobody can sign in. The apps it hosts aren’t affected.'
    case 'link':
      return 'That link has been used already, or it’s too old. You need a new one: from an owner of the team, or, if you hold the server, from the command below.'
    case 'password':
      return 'That name and password don’t go together. Check both and try again.'
    case 'tries':
      return 'Too many tries. Wait ten minutes, then try again.'
  }
}

function SignIn() {
  const { next, error, login } = Route.useSearch()
  const { server, github, passwords } = Route.useLoaderData()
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
    <main className="flex min-h-svh items-center justify-center bg-canvas px-4 py-12">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <Logo className="mb-4 size-11" />
          <CardTitle className="display text-2xl">Sign in to forkrail</CardTitle>
          <CardDescription>
            {secret
              ? 'Signing you in…'
              : passwords
                ? 'With the name and password you chose here.'
                : github
                  ? 'Use the GitHub account you set forkrail up with, or the one an owner added to this team.'
                  : 'Forkrail runs on this server. Whoever holds the server signs in with a link made on it.'}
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
              {message(error, login)}
            </p>
          )}
          {passwords && !secret && (
            <form method="post" action="/auth/password" className="flex flex-col gap-3">
              <input type="hidden" name="next" value={next ?? '/'} />
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="name">Name</Label>
                <Input id="name" name="name" required autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="password">Password</Label>
                <Input id="password" name="password" type="password" required autoComplete="current-password" maxLength={256} />
              </div>
              <Button type="submit" className="mt-1 w-full">
                Sign in
              </Button>
            </form>
          )}
          {github && !secret && (
            <Button asChild variant={passwords ? 'outline' : 'default'} className="w-full">
              <a href={`/auth/github?next=${encodeURIComponent(next ?? '/')}`}>
                <GithubMark className="size-4" />
                Continue with GitHub
              </a>
            </Button>
          )}
          {server && !secret && (
            <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
              <p>
                {passwords
                  ? 'Forgot it? If you hold the server, run this on it as root and open the link it prints. Anyone else can ask an owner of the team for a link.'
                  : github
                    ? 'Or, if you hold the server, run this on it as root and open the link it prints:'
                    : 'Run this on the server as root, then open the link it prints:'}
              </p>
              <Copyable text="forkrail sign-in" className="text-foreground" />
            </div>
          )}
        </CardContent>
      </Card>
    </main>
  )
}
