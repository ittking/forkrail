import { Trans, useTranslation } from 'react-i18next'
import { localizeError } from '#/i18n/errors'
import { accountHead } from './_app.account'
import { useEffect } from 'react'
import { Link, createFileRoute, useHydrated } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { CircleCheck, CircleX, Loader2 } from 'lucide-react'

import { SettingCard } from '#/components/settings'
import { Button } from '#/components/ui/button'
import { verifyNotifyEmail } from '#/lib/api'

/**
 * Where a verification email's link lands. The address becomes the signed-in
 * person's once the page has opened in their browser: the check is a request
 * the page makes, so a mail scanner fetching the link changes nothing.
 */
export const Route = createFileRoute('/_app/account/notifications/verify')({
  validateSearch: (search: Record<string, unknown>): { token?: string } => (typeof search.token === 'string' ? { token: search.token.slice(0, 200) } : {}),
  head: ({ matches }) => accountHead(matches, 'verifyEmail'),
  component: VerifyEmail,
})

const WHY = {
  none: 'account.verifyReason_none',
  expired: 'account.verifyReason_expired',
  wrong: 'account.verifyReason_wrong',
} as const

function VerifyEmail() {
  const { t, i18n } = useTranslation()
  const { token } = Route.useSearch()
  const hydrated = useHydrated()
  const client = useQueryClient()
  // Asked once, from the browser; a query so a second render doesn't ask again.
  const result = useQuery({
    queryKey: ['verify-email', token ?? ''],
    queryFn: () => verifyNotifyEmail({ data: { token: token ?? '' } }),
    enabled: hydrated && !!token,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  })
  useEffect(() => {
    if (result.data?.ok) void client.invalidateQueries({ queryKey: ['notify-prefs'] })
  }, [result.data, client])

  const back = (
    <Button asChild size="sm" variant="outline">
      <Link to="/account/notifications">{t('home.notifySettings')}</Link>
    </Button>
  )

  if (!token) return <SettingCard title={t('account.verifyEmail')} description={t('account.verifyNoToken')} action={back} />
  if (result.error) return <SettingCard title={t('account.verifyEmail')} description={t('account.verifyError', { error: localizeError((result.error as Error).message, i18n.language) })} action={back} />
  if (!result.data) {
    return (
      <SettingCard title={t('account.verifyEmail')}>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {t('account.verifyChecking')}
        </p>
      </SettingCard>
    )
  }
  const r = result.data
  return (
    <SettingCard title={r.ok ? t('account.verifySuccess') : t('account.verifyFailure')} action={back}>
      <p className="flex items-start gap-2.5 text-sm">
        {r.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-error" />}
        <span>{r.ok ? <Trans t={t} i18nKey="account.verifyEmailGoesTo" values={{ email: r.email }} components={{ address: <span className="font-medium" /> }} /> : t(WHY[r.reason])}</span>
      </p>
    </SettingCard>
  )
}
