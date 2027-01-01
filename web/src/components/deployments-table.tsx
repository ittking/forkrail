import { copyText } from '#/lib/clipboard'
import { type TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { ChevronDown, Ellipsis, GitBranch, GitCommitHorizontal, Search, Terminal, Webhook } from 'lucide-react'

import type { DeployStatus as Status, Deployment, Target } from '#/lib/data/types'
import { ago, dateTime, ms } from '#/lib/format'
import { onServer } from '#/lib/place'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { type DeploymentAction, deletable, productionMove, useDeploymentActions } from './actions'
import { Tag } from './common'
import { BuiltWith } from './logos'
import { PersonAvatar, ProjectLogo } from './project-logo'
import { ProjectName, useProjectTitles } from './project-name'
import { DeployStatus, Dot } from './status'

/** How a deployment was asked for, in a few words. */
export function madeBy(d: Pick<Deployment, 'via' | 'deployHook'>, t: TFunction) {
  if (d.via === 'hook') return d.deployHook ? t('deploy.viaNamedHook', { name: d.deployHook.name }) : t('deploy.viaHook')
  return d.via === 'dashboard' ? t('deploy.viaDashboard') : d.via === 'git' ? t('deploy.viaGit') : 'forkrail deploy'
}

const STATUSES: Status[] = ['ready', 'building', 'error', 'canceled']
const STATUS_DOT: Record<Status, string> = { ready: 'text-success', building: 'text-warning', error: 'text-error', canceled: 'text-neutral', queued: 'text-neutral' }

export function DeploymentsTable({ deployments, now, showProject = false }: { deployments: Deployment[]; now: number; showProject?: boolean }) {
  const { t } = useTranslation()
  const [target, setTarget] = useState<'all' | Target>('all')
  const [statuses, setStatuses] = useState<Status[]>([])
  const [text, setText] = useState('')
  const title = useProjectTitles()

  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase()
    // A project is found by either name: the one it's shown by, or its id, which its addresses keep.
    const project = (d: Deployment) => d.project.includes(needle) || title(d.project).includes(needle)
    return deployments.filter(
      (d) =>
        (target === 'all' || d.target === target) &&
        (statuses.length === 0 || statuses.includes(d.status)) &&
        (!needle || d.id.includes(needle) || project(d) || d.source.command.includes(needle) || d.url.includes(needle) || !!d.git?.message.toLowerCase().includes(needle)),
    )
  }, [deployments, target, statuses, text, title])

  const counts = useMemo(() => {
    const c: Partial<Record<Status, number>> = {}
    for (const d of deployments) c[d.status] = (c[d.status] ?? 0) + 1
    return c
  }, [deployments])

  /** Each project's production deployment, which decides between promote and rollback. */
  const current = useMemo(() => new Map(deployments.filter((d) => d.current).map((d) => [d.project, d])), [deployments])
  const actions = useDeploymentActions()

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="min-w-[220px] flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={showProject ? t('deploy.searchProjectDeployments') : t('deploy.searchProjectDeploymentIds')}
            aria-label={t('deploy.searchDeployments')}
          />
        </InputGroup>
        <Select value={target} onValueChange={(v) => setTarget(v as 'all' | Target)}>
          <SelectTrigger className="w-44" aria-label={t('deploy.environment')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('deploy.allEnvironments')}</SelectItem>
            <SelectItem value="production">{t('deploy.production')}</SelectItem>
            <SelectItem value="preview">{t('deploy.preview')}</SelectItem>
          </SelectContent>
        </Select>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="gap-2 font-normal">
              {statuses.length === 0 ? (
                t('deploy.status')
              ) : (
                <span className="flex items-center gap-1">
                  {statuses.map((s) => (
                    <Dot key={s} className={cn(STATUS_DOT[s], 'size-2')} />
                  ))}
                  <span className="ml-1">{statuses.length === 1 ? t('status.' + statuses[0]) : t('deploy.selectedStatuses', { count: statuses.length })}</span>
                </span>
              )}
              <ChevronDown className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {STATUSES.map((s) => (
              <DropdownMenuCheckboxItem
                key={s}
                checked={statuses.includes(s)}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) => setStatuses((cur) => (on ? [...cur, s] : cur.filter((x) => x !== s)))}
              >
                <Dot className={STATUS_DOT[s]} />
                {t('status.' + s)}
                <span className="tnum ml-auto text-xs text-muted-foreground">{counts[s] ?? 0}</span>
              </DropdownMenuCheckboxItem>
            ))}
            {statuses.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setStatuses([])}>{t('deploy.clear')}</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="overflow-hidden rounded-2xl bg-card shadow-card">
        {rows.map((d) => (
          <Row key={`${d.project}-${d.id}`} d={d} now={now} showProject={showProject} move={productionMove(d, current.get(d.project))} act={actions.open} />
        ))}
        {rows.length === 0 && (
          <div className="px-4 py-14 text-center">
            <p className="text-sm font-medium">{t('deploy.noMatchingDeployments')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('deploy.noMatchingDeploymentsHelp')}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-4"
              onClick={() => {
                setText('')
                setStatuses([])
                setTarget('all')
              }}
            >
              {t('deploy.clearFilters')}
            </Button>
          </div>
        )}
      </div>
      {actions.dialogs}
    </div>
  )
}

function Row({
  d,
  now,
  showProject,
  move,
  act,
}: {
  d: Deployment
  now: number
  showProject: boolean
  /** Promote or roll back to it, whichever fits; null for production itself. */
  move: DeploymentAction | null
  act: (kind: DeploymentAction, d: Deployment) => void
}) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const took = d.readyAt ? d.readyAt - d.createdAt : d.status === 'building' ? now - d.createdAt : null
  const open = () => navigate({ to: '/projects/$project/deployments/$id', params: { project: d.project, id: d.id } })
  return (
    <div
      className={cn(
        'relative grid grid-cols-[minmax(0,1fr)_auto_32px] items-center gap-x-3 gap-y-2 border-b py-3 pr-3 pl-5 transition-colors last:border-b-0 hover:bg-muted/60 md:gap-x-6 md:pr-5',
        'md:grid-cols-[minmax(0,1fr)_120px_minmax(0,1.25fr)_112px_32px]',
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {showProject && <ProjectLogo name={d.project} className="size-8" />}
        <div className="min-w-0">
          <Link to="/projects/$project/deployments/$id" params={{ project: d.project, id: d.id }} className="flex min-w-0 items-baseline gap-2 text-sm font-medium after:absolute after:inset-0">
            {showProject && (
              <span className="truncate font-semibold">
                <ProjectName id={d.project} />
              </span>
            )}
            <span className={cn('font-mono text-xs', showProject && 'font-normal text-muted-foreground')}>{d.id}</span>
          </Link>
          <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            {d.target === 'production' ? t('deploy.production') : t('deploy.preview')}
            {d.current && (
              <Tag tone="signal" className="h-5 px-1.5">
                {t('deploy.current')}
              </Tag>
            )}
            {d.staged && (
              <Tag tone="warning" className="h-5 px-1.5" title={t('deploy.stagedTooltip')}>
                {t('deploy.staged')}
              </Tag>
            )}
          </div>
        </div>
      </div>

      <div className="hidden md:block">
        <DeployStatus status={d.status} />
        {took !== null && <p className="tnum mt-1 text-xs text-muted-foreground">{ms(took)}</p>}
      </div>

      <div className="hidden min-w-0 md:block">
        {d.git ? (
          <>
            <p className="flex min-w-0 items-center gap-1.5 text-sm">
              <GitCommitHorizontal className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{d.git.message}</span>
            </p>
            <p className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <GitBranch className="size-3.5 shrink-0" />
              <span className="truncate">{d.git.branch}</span>
              <span className="font-mono">{d.git.sha}</span>
              {d.redeployOf ? (
                <span className="shrink-0 whitespace-nowrap">
                  · <Trans t={t} i18nKey="deploy.redeployOf" values={{ id: d.redeployOf }} components={{ id: <span className="font-mono text-signal-ink" /> }} />
                </span>
              ) : (
                d.deployHook && <span className="min-w-0 truncate">· {madeBy(d, t)}</span>
              )}
            </p>
          </>
        ) : (
          <>
            {d.source.command ? (
              <p className="flex min-w-0 items-center gap-1.5 text-sm">
                <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono text-xs">{d.source.command}</span>
              </p>
            ) : d.redeployOf || d.status !== 'ready' || d.via === 'hook' ? (
              <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                {d.via === 'hook' && !d.redeployOf ? <Webhook className="size-3.5 shrink-0" /> : <Terminal className="size-3.5 shrink-0" />}
                <span className="truncate">
                  {d.redeployOf ? (
                    <>
                      <Trans t={t} i18nKey="deploy.redeployOf" values={{ id: d.redeployOf }} components={{ id: <span className="font-mono text-signal-ink" /> }} />
                    </>
                  ) : (
                    madeBy(d, t)
                  )}
                </span>
              </p>
            ) : (
              <p className="flex min-w-0 text-sm text-muted-foreground">
                <BuiltWith runtime={d.runtime} framework={d.framework} memoryMb={d.memoryMb} />
              </p>
            )}
            {!d.error && (d.source.command || !onServer) && (
              <p className="mt-1 flex min-w-0 text-xs text-muted-foreground">
                {d.source.command ? <BuiltWith runtime={d.runtime} framework={d.framework} memoryMb={d.memoryMb} /> : <span className="truncate">{Object.keys(d.versions).join(', ')}</span>}
              </p>
            )}
          </>
        )}
        {d.error && <p className="mt-1 truncate text-xs text-error">{localizeError(d.error, i18n.language)}</p>}
      </div>

      <div className="flex flex-col items-end gap-1 text-xs text-muted-foreground md:flex-row md:items-center md:justify-end md:gap-2">
        <span className="md:hidden">
          <DeployStatus status={d.status} className="text-xs" />
        </span>
        {/* The time ends where the avatar starts, and the avatar sits at the row's edge: every row's lines up, whatever the time says. */}
        <span className="flex items-center justify-end gap-2">
          <span className="tnum truncate text-right whitespace-nowrap" title={dateTime(d.createdAt, i18n.language)}>
            {ago(d.createdAt, now, i18n.language)}
          </span>
          {d.creator ? <PersonAvatar handle={d.creator} /> : <span className="size-5 shrink-0" aria-hidden />}
        </span>
      </div>

      <div className="relative z-10">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t('deploy.actionsFor', { name: d.id })}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={open}>{t('deploy.inspectDeployment')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => window.open(`https://${d.url}`, '_blank', 'noopener,noreferrer')}>{t('projects.visit')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copyText(`https://${d.url}`, t)}>{t('deploy.copyUrl')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            {move === 'promote' && <DropdownMenuItem onSelect={() => act('promote', d)}>{t('deploy.promoteProduction')}</DropdownMenuItem>}
            {move === 'rollback' && <DropdownMenuItem onSelect={() => act('rollback', d)}>{t('deploy.rollback')}</DropdownMenuItem>}
            <DropdownMenuItem disabled={d.status !== 'ready'} onSelect={() => act('redeploy', d)}>
              {t('deploy.redeploy')}
            </DropdownMenuItem>
            {d.remote && (d.status === 'building' || d.status === 'queued') && (
              <DropdownMenuItem variant="destructive" onSelect={() => act('cancel', d)}>
                {t('deploy.cancelDeployment')}
              </DropdownMenuItem>
            )}
            {deletable(d) && (
              <DropdownMenuItem variant="destructive" onSelect={() => act('delete', d)}>
                {t('deploy.delete')}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
