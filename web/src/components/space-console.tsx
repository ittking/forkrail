import { SpaceGrants } from './space-grants'
import { SpaceActivity } from './space-activity'
import { lazy, Suspense, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Navigate } from '@tanstack/react-router'
import { labels } from '#/lib/space-navigation'
import { useSpaceShell } from '#/lib/space-shell-context'
import { EmptyWorkspace } from './space-switcher'
import { SpaceSettings } from './space-settings'
import { Page } from './common'
import { LanguagePicker } from '#/i18n/provider'
import { useTheme } from '#/lib/theme'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './ui/select'

function useWords() {
  const { i18n } = useTranslation()
  return (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
}

const Dashboard = lazy(() => import('./space-dashboard'))
const tools = {
  dashboard: Dashboard,
  overview: Dashboard,
  access: lazy(() => import('./space-access').then((m) => ({ default: m.SpaceAccess }))),
  account: lazy(() => import('./space-account').then((m) => ({ default: m.SpaceAccount }))),
  notices: lazy(() => import('./space-notices').then((m) => ({ default: m.SpaceNotices }))),
  analytics: lazy(() => import('./space-analytics').then((m) => ({ default: m.SpaceAnalytics }))),
  git: lazy(() => import('./space-git').then((m) => ({ default: m.SpaceGit }))),

  logs: lazy(() => import('./space-insights').then((m) => ({ default: m.SpaceLogs }))),
  resources: lazy(() => import('./space-insights').then((m) => ({ default: m.SpaceInsights }))),
  storage: lazy(() => import('./space-storage').then((m) => ({ default: m.SpaceStorage }))),
  releases: lazy(() => import('./space-releases').then((m) => ({ default: m.SpaceReleases }))),
  config: lazy(() => import('./space-config').then((m) => ({ default: m.SpaceConfig }))),
  domains: lazy(() => import('./space-hosts').then((m) => ({ default: m.SpaceHosts }))),
  automation: lazy(() => import('./space-automation').then((m) => ({ default: m.SpaceAutomation }))),
  network: lazy(() => import('./space-network').then((m) => ({ default: m.SpaceNetwork }))),
}
export function SpaceConsole() {
  const { view, refresh, failed, route, lang, path } = useSpaceShell()
  const { page, project, valid } = route
  const selected = view?.projects.find((p) => p.id === (project || route.scopeId))
  const t = useWords()
  const title =
    path === '/workspaces' ? labels.workspaces[lang] : valid ? labels[page === 'git' && !project ? 'grants' : page][lang] : 'Orbit'
  useEffect(() => {
    document.title = [title, selected?.name, view?.current?.name, 'Orbit'].filter(Boolean).join(' – ')
  }, [title, selected?.name, view?.current?.name])
  if (route.scopeId && view && !selected) return <Navigate to={path} search={{}} replace />
  if (failed || !valid || (project && view && !selected))
    return (
      <div className="grid min-h-64 place-content-center gap-4 text-center">
        <p>{t('当前页面不可用，请检查空间权限或稍后重试。', 'Page unavailable. Check your workspace access or try again.')}</p>
        <a href="/" className="underline">
          {t('返回首页', 'Go home')}
        </a>
      </div>
    )
  if (!view)
    return (
      <div className="grid min-h-64 place-items-center">
        <Loader2 className="size-5 animate-spin" />
      </div>
    )
  const space = view.current
  if (!space) return <EmptyWorkspace view={view} />
  if (path === '/workspaces') return <Navigate to={'/w/' + space.id + '/dashboard'} replace />
  const Tool = Object.hasOwn(tools, page) ? tools[page as keyof typeof tools] : null
  return (
    <Page
      className={
        route.area === 'members'
          ? 'max-w-[944px] py-8 md:py-14'
          : route.area === 'settingsHub'
            ? 'max-w-[744px] py-8 md:py-14'
            : 'max-w-none p-4 md:p-5'
      }
    >
      <div
        className="min-w-0 space-y-6"
        key={[view.user.id, space.id, space.role, project, page, space.domain, view.projects.map((p) => p.id + p.host).join('.')].join(':')}
      >
        {!selected && page === 'preferences' && <Preferences />}
        {!selected && (page === 'members' || page === 'settings') && <SpaceSettings view={view} tab={page} refresh={refresh} />}
        {!selected && page === 'git' && view.canGrantRepositories && <SpaceGrants key={view.current!.id + view.user.id} view={view} />}
        {page === 'activity' && <SpaceActivity view={view} />}
        {!selected && page === 'git' && !view.canGrantRepositories && (
          <p className="text-sm text-muted-foreground">
            {t('请联系空间所有者或管理员管理 GitHub 配置。', 'Ask a workspace owner or administrator to manage GitHub configuration.')}
          </p>
        )}
        {Tool && (selected || page !== 'git') ? (
          <Suspense fallback={<Loader2 className="size-5 animate-spin" />}>
            <Tool view={view} project={selected} />
          </Suspense>
        ) : null}
      </div>
    </Page>
  )
}

function Preferences() {
  const { lang } = useSpaceShell()
  const { theme, setTheme } = useTheme()
  const appearance = lang ? 'Theme' : '主题'
  return (
    <section className="space-y-7">
      <h1 className="text-2xl font-semibold">{labels.preferences[lang]}</h1>
      <div className="space-y-2">
        <h2 className="text-sm font-semibold">{lang ? 'Language and appearance' : '语言与外观'}</h2>
        <div className="divide-y rounded-xl bg-card shadow-card">
          <div className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
            <div>
              <span className="font-medium">{lang ? 'Language' : '语言'}</span>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {lang
                  ? 'Defaults to the system language; other languages use English.'
                  : '默认跟随系统语言；非中文或英文环境使用英文。'}
              </p>
            </div>
            <div className="[&_button]:h-8 [&_button]:w-44 [&_button]:justify-between [&_button]:border [&_button]:border-input [&_button]:text-foreground">
              <LanguagePicker />
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
            <span className="font-medium">{appearance}</span>
            <Select
              value={theme}
              onValueChange={(v) => {
                if (v === 'light' || v === 'dark' || v === 'system') setTheme(v)
              }}
            >
              <SelectTrigger aria-label={appearance} className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="light">{lang ? 'Light' : '浅色'}</SelectItem>
                <SelectItem value="dark">{lang ? 'Dark' : '深色'}</SelectItem>
                <SelectItem value="system">{lang ? 'System' : '跟随系统'}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
    </section>
  )
}
