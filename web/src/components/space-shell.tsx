import { useCallback, useEffect, useState, useRef, type ReactNode } from 'react'
import { Link, Navigate, useCanGoBack, useNavigate, useRouter, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  Boxes,
  Rocket,
  Activity,
  Globe,
  Database,
  Settings,
  Users,
  ArrowLeft,
  CircleHelp,
  Network,
  Workflow,
  Box,
  KeyRound,
  GitBranch,
  ScrollText,
  History,
  ChartLine,
  ChartNoAxesCombined,
  type LucideIcon,
  Search,
  LogOut,
  User,
  Archive,
  RefreshCw,
  SlidersHorizontal,
  Bell,
} from 'lucide-react'
import {
  detailParent,
  labels,
  matchesSetting,
  monitoringScope,
  monitorSearch,
  navigation,
  primary,
  projectSettings,
  replaceDetail,
  workspaceSettings,
  type Section,
} from '#/lib/space-navigation'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Input } from './ui/input'
import { cn } from '#/lib/utils'
import { MemberNavigation } from './space-settings'
import { SpaceSwitcher } from './space-switcher'
import { SpaceBell } from './space-bell'
import { Face } from './project-logo'
import { SidebarProvider, SidebarInset, SidebarTrigger, useSidebar } from './ui/sidebar'
import { Sheet, SheetContent, SheetTitle } from './ui/sheet'
import { Tooltip, TooltipTrigger, TooltipContent } from './ui/tooltip'
import { ProjectMenu } from './space-project'
import { NewProject } from './space-new-project'
import { Button } from './ui/button'
import { Popover, PopoverTrigger, PopoverContent } from './ui/popover'
import { Command, CommandDialog, CommandInput, CommandList, CommandEmpty, CommandItem, CommandGroup } from './ui/command'

import { Context, useSpaceShell } from '#/lib/space-shell-context'

function RailTip({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={7} className="rounded-md px-2 py-1 text-xs [&>span:last-child]:hidden">
        {title}
      </TooltipContent>
    </Tooltip>
  )
}

const adminGroups = [
  {
    title: labels.system,
    entries: [
      ['/settings/deployments', '构建与保留', 'Builds and retention', SlidersHorizontal],
      ['/settings/backups', '备份与恢复', 'Backups and restore', Archive],
      ['/settings/updates', '系统更新', 'Updates', RefreshCw],
    ],
  },
] as const

export function SpaceShell({ children, open, docs }: { children: ReactNode; open: boolean; docs: string }) {
  const path = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).pathname })
  const app = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).search.app })
  const route = navigation(path, app)
  const { i18n } = useTranslation()
  const lang = i18n.language.startsWith('zh') ? 0 : 1
  const [loaded, setLoaded] = useState<SpaceView>()
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const spaceId = route.spaceId || loaded?.current?.id || ''
  const view = (loaded?.current?.id ?? '') === spaceId ? loaded : undefined
  const restore = !spaceId
  const scope = useRef(spaceId)
  const refresh = useCallback(async () => {
    if (scope.current !== spaceId) return
    const n = ++generation.current
    try {
      const next = await spaceRequest<SpaceView>('view', { spaceId, restore })
      if (n === generation.current) {
        setLoaded(next)
        setFailed(false)
      }
    } catch (error) {
      if (n === generation.current) {
        setLoaded(undefined)
        setFailed(true)
      }
      throw error
    }
  }, [spaceId, restore])
  useEffect(() => {
    scope.current = spaceId
    const reload = () => void refresh().catch(() => {})
    const suspend = () => {
      ++generation.current
      setLoaded(undefined)
    }
    setFailed(false)
    reload()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload()
    }, 30000)
    window.addEventListener('focus', reload)
    window.addEventListener('orbit:profile', reload)
    window.addEventListener('pageshow', reload)
    window.addEventListener('pagehide', suspend)
    return () => {
      ++generation.current
      clearInterval(timer)
      window.removeEventListener('focus', reload)
      window.removeEventListener('orbit:profile', reload)
      window.removeEventListener('pageshow', reload)
      window.removeEventListener('pagehide', suspend)
    }
  }, [refresh, spaceId])
  return (
    <Context.Provider value={{ view, refresh, failed, route, lang, path }}>
      <SidebarProvider defaultOpen={open} className="orbit-shell h-svh overflow-hidden bg-canvas">
        <Frame docs={docs}>{children}</Frame>
      </SidebarProvider>
    </Context.Provider>
  )
}

function Frame({ children, docs }: { children: ReactNode; docs: string }) {
  const { view, path, lang, route } = useSpaceShell()
  const { setOpenMobile, openMobile, isMobile, setOpen, open } = useSidebar()
  const navigate = useNavigate()
  const [search, showSearch] = useState(false)
  const main = useRef<HTMLElement>(null)
  const current = view?.current
  const base = current ? '/w/' + current.id : '/workspaces'
  const system = !!route.system
  useEffect(() => {
    setOpenMobile(false)
    showSearch(false)
    main.current?.scrollTo(0, 0)
  }, [path, setOpenMobile])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        showSearch((s) => !s)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  const label = (id: Section) => labels[id][lang]
  const identity = view ? [view.user.id, current?.id, current?.role].join(':') : ''
  const project = view?.projects.find((p) => p.id === route.project)
  const scope = monitoringScope(view?.projects ?? [], route.scopeId)
  const { area } = route
  const parent = detailParent(route, current?.id)
  const hasPanel = area !== 'workspaces'
  const settingsPath = current ? base + '/preferences' : view?.user.admin ? '/settings/deployments' : undefined
  const section = project ? base + '/projects/' + project.id : base
  const row = (to: string, title: string, Icon: LucideIcon, active = path === to) => (
    <Link
      key={to}
      to={to}
      search={monitorSearch(route, to)}
      replace={replaceDetail(path, to)}
      aria-current={active ? 'page' : undefined}
      onClick={() => setOpenMobile(false)}
      className={cn(
        'flex h-7 min-w-0 items-center gap-2 rounded-lg px-2 text-[13px] leading-[18px] transition-colors outline-none focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring',
        active
          ? area === 'settingsHub'
            ? 'bg-card font-semibold text-foreground inset-ring inset-ring-input'
            : 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
          : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
      )}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{title}</span>
    </Link>
  )
  const group = (title: string, content: ReactNode) => (
    <section className="mb-5">
      <h3 className="flex h-7 items-center px-2 text-xs font-semibold text-muted-foreground">{title}</h3>
      <div className="space-y-px">{content}</div>
    </section>
  )
  const railClass =
    'inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground [&_svg]:size-4'
  const railItem = (id: 'projects' | 'resources' | 'settingsHub' | 'members', to: string, Icon: LucideIcon) => (
    <RailTip title={label(id)}>
      <Link
        to={to}
        search={monitorSearch(route, to)}
        replace={replaceDetail(path, to)}
        aria-label={label(id)}
        aria-current={area === id ? 'page' : undefined}
        className={railClass}
        onClick={() => {
          if (!isMobile) setOpen(true)
        }}
      >
        <Icon />
      </Link>
    </RailTip>
  )
  const rail = (
    <nav
      aria-label={lang ? 'Main navigation' : '主导航'}
      className="flex w-12 shrink-0 flex-col items-center gap-1.5 overflow-y-auto bg-canvas py-2"
    >
      {view ? <SpaceSwitcher key={identity} view={view} /> : <span className="size-8" />}
      <RailTip title={lang ? 'Search (⌘K / Ctrl+K)' : '搜索 (⌘K / Ctrl+K)'}>
        <button
          className={railClass}
          aria-label={lang ? 'Search' : '搜索'}
          aria-keyshortcuts="Meta+K Control+K"
          onClick={() => {
            setOpenMobile(false)
            showSearch(true)
          }}
        >
          <Search />
        </button>
      </RailTip>
      <div className="h-1" />
      {current && railItem('projects', base + '/dashboard', Boxes)}
      {current && railItem('resources', base + '/resources', Activity)}
      {current && railItem('members', base + '/members', Users)}
      <div className="mt-auto" />
      <RailTip title={lang ? 'Documentation' : '文档'}>
        <a className={railClass} href={docs + '/docs'} aria-label={lang ? 'Documentation' : '文档'} target="_blank" rel="noreferrer">
          <CircleHelp />
        </a>
      </RailTip>
      {settingsPath && railItem('settingsHub', settingsPath, Settings)}
      {view && <UserMenu key={identity} view={view} settingsPath={settingsPath} />}
    </nav>
  )
  const panel = (
    <aside
      aria-label={label(area)}
      className="flex min-h-0 w-[min(280px,32vw)] shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground max-md:w-auto max-md:flex-1"
    >
      <div className="flex h-12 shrink-0 items-center gap-1 px-4">
        <h2 className="mr-auto truncate text-sm font-semibold">{area === 'projects' && project ? project.name : label(area)}</h2>
        {area === 'resources' && current && view && !system && (
          <Select
            value={scope?.id ?? 'all'}
            onValueChange={(value) => {
              setOpenMobile(false)
              void navigate({ to: path, search: value === 'all' ? {} : { app: value }, replace: true, resetScroll: false })
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={lang ? 'Monitoring scope' : '监控范围'}
              title={scope?.name ?? (lang ? 'All apps' : '全部应用')}
              className="max-w-[60%] min-w-0 px-2 text-[13px] [&_[data-slot=select-value]]:block [&_[data-slot=select-value]]:truncate"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="end" className="max-w-64">
              <SelectItem value="all">{lang ? 'All apps' : '全部应用'}</SelectItem>
              {view.projects.map((app) => (
                <SelectItem key={app.id} value={app.id}>
                  {app.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {area === 'projects' && current && view && current.role !== 'viewer' && <NewProject key={identity} view={view} compact />}
      </div>
      <div className="scroll-thin min-h-0 flex-1 scroll-py-1 overflow-y-auto px-2 pt-1 pb-4">
        {parent && <DetailBack fallback={parent} close={() => setOpenMobile(false)} />}
        {area === 'projects' && current && (
          <>
            {group(
              lang ? 'Overview' : '概览',
              <>
                {project
                  ? row(section, label('overview'), ChartNoAxesCombined, route.page === 'overview')
                  : row(base + '/dashboard', label('dashboard'), ChartNoAxesCombined)}
                {project && row(section + '/releases', label('releases'), Rocket)}
                {project && row(section + '/domains', label('domains'), Globe)}
                {project && row(section + '/network', label('network'), Network)}
                {project && row(section + '/automation', label('automation'), Workflow)}
              </>,
            )}
            {project
              ? group(
                  label('projectSettings'),
                  <>
                    {row(section + '/config', label('config'), SlidersHorizontal)}
                    {row(section + '/git', label('git'), GitBranch)}
                    {row(section + '/storage', label('storage'), Database)}
                  </>,
                )
              : group(
                  lang ? 'All apps' : '全部应用',
                  view?.projects.length ? (
                    view.projects.map((p) => (
                      <div key={p.id} className="flex min-w-0 items-center gap-1 rounded-lg pe-1 hover:bg-sidebar-accent/60 has-[[data-state=open]]:bg-sidebar-accent/60 [&>a]:flex-1 [&>a]:hover:bg-transparent">
                        {row(base + '/projects/' + p.id, p.name, Box)}
                        <ProjectMenu view={view} project={p} />
                      </div>
                    ))
                  ) : (
                    <p className="px-2 py-1 text-[13px] text-muted-foreground">{lang ? 'No apps yet' : '暂无应用'}</p>
                  ),
                )}
          </>
        )}
        {area === 'resources' && current && (
          <>
            {group(
              label('workspace'),
              <>
                {row(base + '/resources', label('usage'), Activity)}
                {row(base + '/analytics', label('analytics'), ChartLine)}
              </>,
            )}
            {group(lang ? 'Logs' : '日志', row(base + '/logs', label('logs'), ScrollText))}
          </>
        )}
        {area === 'members' && current && view && <MemberNavigation view={view} close={() => setOpenMobile(false)} />}
        {area === 'settingsHub' && view && <SettingsPanel key={identity} view={view} row={row} />}
      </div>
    </aside>
  )
  if (path === '/infrastructure' && view?.user.admin && current) {
    return <Navigate to={base + '/resources'} replace />
  }
  return (
    <>
      {isMobile ? (
        <Sheet open={openMobile} onOpenChange={setOpenMobile}>
          <SheetContent
            side="left"
            showCloseButton={false}
            className={cn('flex flex-row gap-0 p-0', !hasPanel ? 'w-12' : 'w-[min(328px,92vw)]')}
            aria-describedby={undefined}
          >
            <SheetTitle className="sr-only">{label(area)}</SheetTitle>
            {rail}
            {hasPanel && panel}
          </SheetContent>
        </Sheet>
      ) : (
        rail
      )}
      <div className="flex min-w-0 flex-1 overflow-hidden bg-background md:my-2 md:mr-2 md:rounded-xl md:ring-1 md:ring-foreground/10">
        {!isMobile && open && hasPanel && panel}
        <SidebarInset ref={main} id="app-main" data-scroll-restoration-id="app-main" className="scroll-thin min-w-0 overflow-y-auto">
          <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-2 border-b bg-background px-4">
            {(isMobile || hasPanel) && <SidebarTrigger className="-ml-1.5 text-muted-foreground" />}
            <Crumbs />
            <div className="ml-auto flex items-center gap-1">{view && current && <SpaceBell key={identity} view={view} />}</div>
          </header>
          <div className="flex min-w-0 flex-1 flex-col">
            {system && !view?.user.admin ? (
              <a className="m-8" href="/">
                {lang ? 'Go home' : '返回首页'}
              </a>
            ) : (
              children
            )}
          </div>
        </SidebarInset>
      </div>
      <SearchMenu key={identity} open={search} change={showSearch} />
    </>
  )
}

function DetailBack({ fallback, close }: { fallback: string; close: () => void }) {
  const { lang } = useSpaceShell()
  const router = useRouter()
  const canGoBack = useCanGoBack()
  return (
    <button
      type="button"
      className="mb-3 flex h-7 w-full items-center gap-2 rounded-lg px-2 text-[13px] leading-[18px] text-sidebar-foreground transition-colors outline-none hover:bg-sidebar-accent/60 hover:text-foreground focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring"
      onClick={() => {
        close()
        if (canGoBack) router.history.back()
        else void router.navigate({ to: fallback, replace: true })
      }}
    >
      <ArrowLeft className="size-3.5 shrink-0" />
      {lang ? 'Back' : '返回'}
    </button>
  )
}

function Crumbs() {
  const { view, route, lang, path } = useSpaceShell()
  const s = view?.current
  const items: Array<[string, string?]> = []
  const label = (id: Section) => labels[id][lang]
  const project = view?.projects.find((p) => p.id === route.project)
  if (path === '/infrastructure') {
    if (view?.user.admin) items.push([label('resources'), s ? '/w/' + s.id + '/resources' : undefined], [label('infrastructure')])
  } else if (route.system) {
    const group = adminGroups.find((group) => group.entries.some(([url]) => url === path))
    items.push([label('settingsHub')])
    const link = group?.entries.find(([url]) => url === path)
    items.push([(link ?? route.system)[lang ? 2 : 1]])
  } else if (!route.spaceId) items.push([label('workspaces')])
  else if (s && route.valid) {
    const base = '/w/' + s.id
    const page = route.page
    if (route.area === 'members') items.push([label('members')])
    else if (route.area === 'settingsHub') items.push([label('settingsHub')])
    else items.push([label(route.group), route.group === 'projects' ? base + '/dashboard' : undefined])
    if (route.group === 'resources') {
      items.push([label(page === 'resources' ? 'usage' : page)])
      const selected = monitoringScope(view?.projects ?? [], route.scopeId)
      if (selected) items.push([selected.name])
    } else if (project) {
      const url = base + '/projects/' + project.id
      items.push([project.name, url])
      if (page === 'overview') items.push([label(page)])
      else {
        if (projectSettings.some((v) => v === page)) items.push([label('projectSettings'), url + '/config'])
        items.push([label(page)])
      }
    } else if (route.area !== 'members') {
      items.push([page === 'git' ? label('grants') : page === 'settings' ? label('general') : label(page)])
    }
  }
  return (
    <nav aria-label={lang ? 'Breadcrumb' : '面包屑'} className="flex min-w-0 items-center gap-1 text-sm">
      {items.map(([title, to], i) => {
        const last = i === items.length - 1
        return (
          <span key={i} className={cn('min-w-0 items-center gap-1', last ? 'flex' : 'hidden sm:flex')}>
            {i > 0 && (
              <span aria-hidden className="mx-1 text-muted-foreground/50">
                /
              </span>
            )}
            {!last && to ? (
              <Link to={to} replace={replaceDetail(path, to)} className="truncate text-muted-foreground hover:text-foreground">
                {title}
              </Link>
            ) : (
              <span aria-current={last ? 'page' : undefined} className="truncate font-medium">
                {title}
              </span>
            )}
          </span>
        )
      })}
    </nav>
  )
}

type SettingEntry = readonly [string, string, string, LucideIcon]
function SettingsPanel({ view, row }: { view: SpaceView; row: (to: string, title: string, icon: LucideIcon) => ReactNode }) {
  const { lang } = useSpaceShell()
  const [search, filter] = useState('')
  const groups: { title: string; entries: readonly SettingEntry[] }[] = []
  const current = view.current
  if (current) {
    const base = '/w/' + current.id + '/'
    groups.push(
      {
        title: lang ? 'Personal' : '个人',
        entries: [
          [base + 'account', ...labels.account, User],
          [base + 'preferences', ...labels.preferences, SlidersHorizontal],
          [base + 'notices', ...labels.notices, Bell],
        ],
      },
      {
        title: labels.currentSpace[lang],
        entries: [
          [base + 'settings', ...labels.general, Settings],
          [base + 'access', ...labels.access, KeyRound],
          [base + 'git', ...labels.grants, GitBranch],
          [base + 'activity', ...labels.activity, History],
        ],
      },
    )
  }
  if (view.user.admin) {
    for (const group of adminGroups) groups.push({ title: group.title[lang], entries: group.entries })
  }
  const visible = groups
    .map((g) => ({ ...g, entries: g.entries.filter((entry) => matchesSetting(search, g.title, entry)) }))
    .filter((g) => g.entries.length)
  const placeholder = lang ? 'Search settings' : '搜索设置'
  return (
    <>
      <div className="relative mb-2">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={search}
          onChange={(e) => filter(e.target.value)}
          aria-label={placeholder}
          placeholder={placeholder}
          className="border-transparent bg-muted pl-8 shadow-none"
        />
      </div>
      {visible.map((g, i) => (
        <section key={g.entries[0][0]} className={cn('mb-3', i > 0 && 'border-t pt-3')}>
          <h3 className="flex h-7 items-center px-2 text-xs font-semibold text-muted-foreground">
            <span className="truncate">{g.title}</span>
          </h3>
          <div className="space-y-px">{g.entries.map(([to, zh, en, icon]) => row(to, lang ? en : zh, icon))}</div>
        </section>
      ))}
      {!visible.length && (
        <p role="status" className="p-2 text-sm text-muted-foreground">
          {lang ? 'No matching settings' : '没有匹配的设置'}
        </p>
      )}
    </>
  )
}

function UserMenu({ view, settingsPath }: { view: SpaceView; settingsPath?: string }) {
  const { lang, path } = useSpaceShell()
  const sidebar = useSidebar()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [path])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button aria-label={view.user.name} className="flex size-8 items-center justify-center rounded-lg hover:bg-sidebar-accent">
          <Face name={view.user.name} className="size-6 shrink-0" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="right" className="w-64 gap-1 p-2">
        <div className="border-b px-2 py-2 text-sm">
          <p className="truncate font-medium">{view.user.name}</p>
          <p className="truncate text-xs text-muted-foreground">{view.user.email}</p>
        </div>
        {settingsPath && (
          <Link
            to={settingsPath}
            replace={replaceDetail(path, settingsPath)}
            onClick={() => {
              setOpen(false)
              if (!sidebar.isMobile) sidebar.setOpen(true)
            }}
            className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm hover:bg-muted"
          >
            <Settings className="size-4" />
            {labels.settingsHub[lang]}
          </Link>
        )}
        <form method="post" action="/sign-out" className="border-t pt-1">
          <Button variant="ghost" className="w-full justify-start" type="submit">
            <LogOut />
            {lang ? 'Sign out' : '退出登录'}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

function SearchMenu({ open, change }: { open: boolean; change: (v: boolean) => void }) {
  const { view, lang, path, route } = useSpaceShell()
  const navigate = useNavigate()
  const base = '/w/' + view?.current?.id
  const go = (to: string) => {
    change(false)
    void navigate({ to, search: monitorSearch(route, to), replace: replaceDetail(path, to) })
  }
  const title = lang ? 'Search apps and pages' : '搜索应用和页面'
  return (
    <CommandDialog open={open} onOpenChange={change} title={title} description={title}>
      <Command>
        <CommandInput placeholder={title} />
        <CommandList>
          <CommandEmpty>{lang ? 'No results' : '没有匹配结果'}</CommandEmpty>
          {view?.current && (
            <>
              {view.projects.length > 0 && (
                <CommandGroup heading={labels.projects[lang]}>
                  {view.projects.map((p) => (
                    <CommandItem key={p.id} value={p.name + ' ' + p.host} onSelect={() => go(base + '/projects/' + p.id)}>
                      {p.name}
                      <span className="ml-auto truncate text-xs text-muted-foreground">{p.host}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              <CommandGroup heading={lang ? 'Workspace' : '工作空间'}>
                {[...primary, 'members', ...workspaceSettings, 'preferences', 'notices', 'account', 'logs', 'analytics'].map((id) => (
                  <CommandItem
                    key={id}
                    value={id + ' ' + labels[id === 'git' ? 'grants' : (id as Section)].join(' ')}
                    onSelect={() => go(base + '/' + id)}
                  >
                    {labels[id === 'git' ? 'grants' : (id as Section)][lang]}
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}
          {view?.user.admin &&
            adminGroups.map((group) => (
              <CommandGroup key={group.title[1]} heading={group.title[lang]}>
                {group.entries.map(([url, zh, en]) => (
                  <CommandItem key={url} value={zh + ' ' + en} onSelect={() => go(url)}>
                    {lang ? en : zh}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
