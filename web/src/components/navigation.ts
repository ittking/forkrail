import { Activity, ChartNoAxesColumn, Database, Globe, Layers, LayoutGrid, Logs, Settings, Variable } from 'lucide-react'

export const TEAM = [
  { to: '/', label: 'nav.projects', icon: LayoutGrid, exact: true },
  { to: '/deployments', label: 'nav.deployments', icon: Layers },
  { to: '/logs', label: 'nav.logs', icon: Logs },
  { to: '/observability', label: 'nav.observability', icon: Activity },
  { to: '/domains', label: 'nav.domains', icon: Globe },
  { to: '/environment-variables', label: 'nav.env', icon: Variable },
  { to: '/storage', label: 'nav.storage', icon: Database },
] as const

export const TEAM_MORE = [
  { to: '/infrastructure', label: 'nav.infrastructure', icon: ChartNoAxesColumn },
  { to: '/settings', label: 'nav.settings', icon: Settings },
] as const
