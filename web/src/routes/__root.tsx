import { ChineseSiteHead } from '#/site/site-head'
import { DashboardHead } from '#/i18n/dashboard-head'
import { createServerFn } from '@tanstack/react-start'
import { getCookie, getRequestHeader } from '@tanstack/react-start/server'
import { useTranslation } from 'react-i18next'
import { LanguageProvider } from '#/i18n/provider'
import { cookie, detect, preference } from '#/i18n/detect'
import { SpaceShell } from '#/components/space-shell'
import { instancePage } from '#/lib/instance-pages'
import { Outlet, useRouterState, HeadContent, Scripts, createRootRouteWithContext, useMatches } from '@tanstack/react-router'
import type { QueryClient } from '@tanstack/react-query'

import { ThemeProvider, getThemeInitScript } from '#/lib/theme'
import { platformInitScript } from '#/site/platform'
import { NotFoundPage } from '#/components/common'
import { Toaster } from '#/components/ui/sonner'
import { TooltipProvider } from '#/components/ui/tooltip'

import appCss from '../styles.css?url'

const initialLanguage = createServerFn({ method: 'GET' }).handler(async () => {
  const choice = preference(getCookie(cookie))
  const { publicOrigin, consoleOrigin, appsDomain } = await import('#/server/site')
  return { sidebarOpen: getCookie('sidebar_state') !== 'false', localConsole: process.env.ORBIT_LOCAL_CONSOLE === '1', spaces: process.env.ORBIT_SPACES === '1' || Boolean(process.env.ORBIT_ADMIN_EMAIL), previewMail: process.env.ORBIT_PREVIEW_MAIL === "1" && process.env.ORBIT_DATA === "sample", publicOrigin, consoleOrigin, appsDomain, choice, locale: choice === 'auto' ? detect(getRequestHeader('accept-language') ?? '') : choice }
})

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // Navigation and hot reload run loaders again. The public host intentionally rejects RPC.
  loader: () => {
    const boot = typeof document === 'undefined' ? undefined : document.documentElement.dataset.orbitInitial
    return boot ? JSON.parse(boot) as Awaited<ReturnType<typeof initialLanguage>> : initialLanguage()
  },
  // Locale is negotiated per request. Shared caches must not reuse this HTML.
  headers: () => ({ Vary: 'Sec-Fetch-Dest, Accept, Accept-Language, Cookie' }),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'orbit' },
      { name: 'robots', content: 'noindex, nofollow' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      // Bump the revision when the artwork changes to refresh cached favicons.
      { rel: 'icon', href: '/favicon.svg?v=4', type: 'image/svg+xml' },
    ],
  }),
  component: RootOutlet,
  shellComponent: RootDocument,
  notFoundComponent: NotFoundPage,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  const initial = Route.useLoaderData()
  return (
    <LanguageProvider initial={initial ?? { choice: 'auto', locale: 'en' }}>
      <Document>{children}</Document>
    </LanguageProvider>
  )
}

function Document({ children }: { children: React.ReactNode }) {
  const initial = Route.useLoaderData()
  const { i18n } = useTranslation()
  const isSite = useMatches().some(
    (m) =>
      m.routeId.startsWith('/docs') ||
      m.routeId.startsWith('/compare') ||
      m.routeId.startsWith('/frameworks') ||
      (m.routeId === '/_app' && Boolean((m.loaderData as { landing?: boolean } | undefined)?.landing)),
  )
  const scope = isSite ? 'site' : 'dashboard'
  return (
    <html lang={i18n.language} data-spaces={initial?.spaces ? 'true' : undefined} data-preview-mail={initial?.previewMail ? 'true' : undefined} data-place="server" data-orbit-initial={JSON.stringify(initial)} data-orbit-site={isSite ? "public" : "console"} suppressHydrationWarning>
      <head>
        {!isSite ? <DashboardHead /> : i18n.language === 'zh-CN' ? <ChineseSiteHead /> : <HeadContent />}
        <script dangerouslySetInnerHTML={{ __html: getThemeInitScript(scope) }} />
        <script dangerouslySetInnerHTML={{ __html: platformInitScript }} />
      </head>
      <body>
        <ThemeProvider scope={scope}>
          <TooltipProvider delayDuration={200}>
            {children}
            <Toaster position="bottom-right" />
          </TooltipProvider>
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  )
}

function RootOutlet(){
 const initial=Route.useLoaderData()
 const path=useRouterState({select:s=>(s.resolvedLocation??s.location).pathname})
 if(initial?.spaces&&(path==='/workspaces'||path.startsWith('/w/')||instancePage(path))){
   return <SpaceShell open={initial.sidebarOpen} docs={initial.publicOrigin}><Outlet/></SpaceShell>
 }
 return <Outlet/>
}
