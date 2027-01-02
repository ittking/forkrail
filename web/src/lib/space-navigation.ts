import { instancePages } from './instance-pages.ts'
export const labels = {
  dashboard: ['统计', 'Dashboard'],
  workspace: ['工作空间', 'Workspace'],
  projects: ['应用', 'Apps'],
  overview: ['统计', 'Dashboard'],
  releases: ['部署', 'Deployments'],
  resources: ['监控', 'Monitoring'],
  usage: ['资源使用', 'Resource usage'],
  logs: ['运行日志', 'Runtime logs'],
  infrastructure: ['整机资源', 'Server resources'],
  analytics: ['网站分析', 'Web analytics'],
  domains: ['域名', 'Domains'],
  storage: ['存储', 'Storage'],
  network: ['网络', 'Network'],
  automation: ['自动化', 'Automation'],
  members: ['成员', 'Members'],
  settingsHub: ['设置', 'Settings'],
  preferences: ['偏好设置', 'Preferences'],
  settings: ['空间设置', 'Workspace settings'],
  general: ['基本信息', 'General'],
  git: ['代码源', 'Code source'],
  currentSpace: ['当前空间', 'Current workspace'],
  config: ['环境与构建', 'Environment and builds'],
  access: ['开发者访问', 'Developer access'],
  activity: ['操作日志', 'Activity log'],
  notices: ['通知', 'Notifications'],
  account: ['账号与会话', 'Account and sessions'],
  system: ['系统', 'System'],
  services: ['服务集成', 'Services'],
  projectSettings: ['应用设置', 'App settings'],
  workspaces: ['工作空间', 'Workspace'],
  personal: ['个人设置', 'Personal settings'],
  grants: ['GitHub 配置', 'GitHub configuration'],
} as const
export type Section = keyof typeof labels
export const primary = ['dashboard', 'resources'] as const
export const workspaceSettings = ['settings', 'git', 'access', 'activity'] as const
export const monitoring = ['resources', 'analytics', 'logs'] as const
export const projectSettings = ['config', 'git', 'storage'] as const
export const projectTabs = ['overview', 'releases', 'resources', 'domains', 'network', 'automation', 'config'] as const
export function navigation(path: string, app?: unknown) {
  const system = instancePages.find(([url]) => url === path)
  const [, prefix, spaceId = '', tab = 'dashboard', project = '', section = 'overview'] = path.split('/')
  const scoped = prefix === 'w'
  const page = (project ? section : tab) as Section
  const valid =
    path === '/workspaces' ||
    !!system ||
    (scoped &&
      !!spaceId &&
      path.split('/').slice(1).every(Boolean) &&
      path.split('/').length <= 6 &&
      (project
        ? tab === 'projects' && [...projectTabs, ...monitoring, ...projectSettings].some((v) => v === page)
        : [
            ...primary,
            ...workspaceSettings,
            'account',
            'preferences',
            'notices',
            'members',
            'analytics',
            'logs',
            'network',
            'automation',
            'config',
          ].includes(page)))
  const instanceGroup = path === '/infrastructure' ? 'resources' : 'system'
  const active = system
    ? instanceGroup
    : !scoped
      ? 'workspaces'
      : monitoring.some((id) => id === page)
        ? 'resources'
        : project
          ? 'dashboard'
          : workspaceSettings.some((v) => v === page)
            ? 'settings'
            : page
  const group: Section = system
    ? instanceGroup
    : !scoped
      ? 'workspaces'
      : active === 'resources'
        ? active
        : active === 'account' || active === 'notices' || active === 'preferences'
          ? 'personal'
          : active === 'members' || active === 'settings'
            ? 'workspace'
            : 'projects'
  const area: Section =
    active === 'members' ? 'members' : group === 'personal' || group === 'workspace' || group === 'system' ? 'settingsHub' : group
  return {
    area,
    group,
    system,
    valid,
    spaceId: scoped ? spaceId : '',
    project: scoped ? project : '',
    scopeId: scoped && !project && monitoring.some((id) => id === page) && typeof app === 'string' ? app : '',
    page,
    active,
  }
}

export function matchesSetting(query: string, group: string, entry: readonly [string, string, string, ...unknown[]]) {
  const [path, zh, en] = entry
  const keywords = path.endsWith('/preferences')
    ? '语言 外观 主题 深色 浅色 language appearance theme dark light'
    : path.endsWith('/access')
      ? 'API CLI MCP 令牌 token'
      : ''
  return [group, zh, en, keywords].some((text) => text.toLowerCase().includes(query.trim().toLowerCase()))
}

// A visit to a detail sidebar occupies one history entry. Opening another
// sidebar (e.g. settings from an app) must preserve the original detail page.
export function replaceDetail(from: string, to: string) {
  const current = navigation(from)
  const next = navigation(to)
  if (!current.valid || !next.valid) return false
  if (current.spaceId && next.spaceId && current.spaceId !== next.spaceId) return false
  if (current.area === 'settingsHub' && next.area === 'settingsHub') return true
  if (current.project && next.project) return true
  return current.area === 'resources' && next.area === 'resources' && !!detailParent(current) && !!detailParent(next)
}

// Used only for direct entries with no earlier router history.
export function detailParent(route: ReturnType<typeof navigation>, currentId?: string) {
  if (!route.valid) return
  const id = route.spaceId || currentId
  const base = id ? '/w/' + id : undefined
  if (route.project && base) {
    if (route.area === 'resources') return base + '/' + route.page
    return base + '/dashboard'
  }
  if (route.system && route.area === 'resources') return base ? base + '/resources' : '/workspaces'
}

export function monitoringScope<T extends { id: string }>(apps: T[], id?: string) {
  return apps.find((app) => app.id === id)
}

export function monitorSearch(route: ReturnType<typeof navigation>, to: string) {
  const next = navigation(to)
  if (!next.valid || next.project || next.spaceId !== route.spaceId || !monitoring.some((page) => page === next.page)) return {}
  const app = route.project || route.scopeId
  return app ? { app } : {}
}

export function legacyMonitor(path: string) {
  const route = navigation(path)
  if (!route.valid || !route.project || !monitoring.some((page) => page === route.page)) return
  return { to: '/w/' + route.spaceId + '/' + route.page, search: { app: route.project }, replace: true }
}
