import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createFileRoute } from '@tanstack/react-router'

import { Copyable, Logo } from '#/components/common'
import { EmailCodeSignIn } from '#/components/email-code-sign-in'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#/components/ui/card'
import { LanguagePicker } from '#/i18n/provider'

const LINK_ERRORS = ['link', 'database'] as const
type Search = { next?: string; error?: (typeof LINK_ERRORS)[number] }

export const Route = createFileRoute('/sign-in')({
  head: ({ matches }) => {
    const initial = matches[0]?.loaderData as { locale?: string } | undefined
    return { meta: [{ title: (initial?.locale === 'zh-CN' ? '登录' : 'Sign in') + ' – orbit' }] }
  },
  validateSearch: (search: Record<string, unknown>): Search => ({
    next: typeof search.next === 'string' ? search.next : undefined,
    error: LINK_ERRORS.find(error => error === search.error),
  }),
  component: SignIn,
})

function SignIn() {
  const { t, i18n } = useTranslation()
  const zh = i18n.language === 'zh-CN'
  const { next, error } = Route.useSearch()
  const form = useRef<HTMLFormElement>(null)
  const linkSecret = useRef<HTMLInputElement>(null)
  const submittingLink = useRef(false)
  const [openingLink, setOpeningLink] = useState(false)

  useEffect(() => { document.title = t('auth.signIn') + ' – orbit' }, [t])

  useEffect(() => {
    // The fragment stays in the browser until this form posts it to the emergency sign-in endpoint.
    const read = () => {
      if (submittingLink.current || !form.current || !linkSecret.current) return
      const secret = /^#([0-9a-f]{64})$/.exec(window.location.hash)?.[1]
      if (!secret) return
      submittingLink.current = true
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
      linkSecret.current.value = secret
      setOpeningLink(true)
      form.current.submit()
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])

  return (
    <main className="relative flex min-h-svh items-center justify-center bg-canvas px-4 py-20">
      <div className="absolute right-4 top-4"><LanguagePicker /></div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <Logo className="mb-4 size-11" />
          <CardTitle className="display text-2xl">{t('auth.title')}</CardTitle>
          <CardDescription aria-live="polite">
            {openingLink ? t('auth.signing') : zh ? '使用发送到邮箱的一次性验证码登录。' : 'Sign in with a one-time code sent to your email.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form ref={form} method="post" action="/auth/link" hidden>
            <input ref={linkSecret} type="hidden" name="secret" />
          </form>
          {!openingLink && (
            <>
              {error && (
                <p role="alert" className="rounded-lg bg-error-soft px-3 py-2.5 text-sm text-foreground ring-1 ring-error/25">
                  {error === 'link'
                    ? zh ? '此紧急登录链接已使用或已过期。请在服务器上生成新链接。' : 'This emergency sign-in link has expired or has already been used. Generate a new link on the server.'
                    : t('errors.database')}
                </p>
              )}
              <EmailCodeSignIn next={next} />
              <details className="border-t pt-4 text-sm text-muted-foreground" open={error !== undefined ? true : undefined}>
                <summary className="cursor-pointer rounded-sm font-medium hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  {zh ? '管理员紧急登录' : 'Emergency administrator access'}
                </summary>
                <div className="mt-2 flex flex-col items-start gap-2">
                  <p>{t('auth.command')}</p>
                  <Copyable text="orbit sign-in" className="text-foreground" />
                </div>
              </details>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  )
}
