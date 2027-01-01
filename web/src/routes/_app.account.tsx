import { useTranslation } from 'react-i18next'
import { useEffect } from 'react'
import { Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'

import { Page, PageHeader } from '#/components/common'
import { SettingsNav } from '#/components/settings'
import en from '#/i18n/en.json'
import zh from '#/i18n/zh-CN.json'
import account from '#/i18n/modules/account.json'

/** Your own account: who you are, where you're signed in, and what you're told about. */
export const Route = createFileRoute('/_app/account')({
  head: ({ matches }) => accountHead(matches, 'account'),
  component: AccountLayout,
})

/** Use the request's locale for the server-rendered title. The layout keeps it current on the client. */
export function accountHead(matches: readonly { loaderData?: unknown }[], page: 'account' | 'notifications' | 'demo' | 'verifyEmail') {
  const initial = matches[0]?.loaderData as { locale?: string } | undefined
  const chinese = initial?.locale === 'zh-CN'
  const label = page === 'verifyEmail' ? account.verifyEmail[chinese ? 1 : 0] : (chinese ? zh : en).nav[page]
  return { meta: [{ title: `${label} – forkrail` }] }
}

function AccountLayout() {
  const { t, i18n } = useTranslation()
  const pathname = useRouterState({ select: (r) => r.location.pathname.replace(/\/$/, '') })
  const titleKey =
    pathname === '/account/notifications/verify' ? 'account.verifyEmail' :
    pathname === '/account/notifications' ? 'nav.notifications' :
    pathname === '/account/demo' ? 'nav.demo' : 'nav.account'
  const title = t(titleKey)
  useEffect(() => {
    document.title = `${title} – forkrail`
  }, [title, pathname, i18n.language])
  return (
    <Page>
      <PageHeader title={t('nav.account')} />
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10">
        <SettingsNav
          items={[
            { label: t('account.general'), to: '/account', active: pathname === '/account' },
            // Its verification link's page too.
            { label: t('nav.notifications'), to: '/account/notifications', active: pathname.startsWith('/account/notifications') },
            { label: t('nav.demo'), to: '/account/demo', active: pathname === '/account/demo' },
          ]}
        />
        <div className="min-w-0 max-w-3xl">
          <Outlet />
        </div>
      </div>
    </Page>
  )
}
