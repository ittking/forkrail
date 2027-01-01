import { copyText } from '#/lib/clipboard'
import { Trans, useTranslation } from 'react-i18next'
import { Suspense } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery, useSuspenseQuery } from '#/lib/react-query'
import { ArrowUpRight, ChevronDown, GitCommitHorizontal, Info, Rocket, Terminal } from 'lucide-react'

import { BarList, Sparkline } from '#/components/charts'
import { useDeploymentActions } from '#/components/actions'
import { Copyable, Detail, Page, Panel, PanelHeader, SectionTitle, Stat, Tag, sectionLink } from '#/components/common'
import { BuiltWith, GithubMark } from '#/components/logos'
import { PersonAvatar, ProjectLogo } from '#/components/project-logo'
import { DiskNotice } from '#/components/disk-notice'
import { ProjectName } from '#/components/project-name'
import { DeploymentPreview, PREVIEW_FRAME, PreviewSkeleton } from '#/components/deployment-preview'
import { BarListsSkeleton, Bone, DetailsSkeleton, StatsSkeleton } from '#/components/skeletons'
import { Skeleton } from '#/components/ui/skeleton'
import { DeployStatus, Dot } from '#/components/status'
import { TrackMap } from '#/components/track-map'
import { Button } from '#/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { q } from '#/lib/api'
import { ago, bytes, compactFor, countryName, dateTime, flag, ms, num, pct, useNow, rate } from '#/lib/format'
import type { Deployment } from '#/lib/data/types'
import { DASHBOARD_PROJECT, onServer } from '#/lib/place'
import { cn } from '#/lib/utils'

export const Route = createFileRoute('/_app/projects/$project/')({
  // The project comes from the state and draws first; the traffic numbers come
  // from ClickHouse, and the preview once production is known, filling in on their own.
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(q.observability(params.project, '24h'))
    if (onServer) void context.queryClient.prefetchQuery(q.functionStats(params.project, '24h'))
  },
  component: ProjectOverview,
})

function ProjectOverview() {
  const { project: name } = Route.useParams()
  return (
    <Suspense fallback={<OverviewSkeleton name={name} />}>
      <Overview name={name} />
    </Suspense>
  )
}

function Overview({ name }: { name: string }) {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.project(name))
  const now = useNow(data?.now ?? 0, 5_000)
  const actions = useDeploymentActions()
  if (!data) return null
  const { project, deployments, domains } = data
  const live = deployments.find((d) => d.current)
  const prod = live ?? deployments[0]
  if (!prod) return <EmptyProject name={name} title={project.title} createdAt={project.createdAt} git={project.git?.repo ?? null} now={now} />
  // Only previews so far (or production deployments waiting for Promote): the production domains
  // answer nothing until one goes to production, so they aren't offered as links. The newest
  // ready deployment is what can be visited, and promoted.
  const latest = live ? undefined : deployments.find((d) => d.status === 'ready')
  const building = deployments.find((d) => d.status === 'building')
  // The production deployment before this one: what a rollback goes back to.
  const previous = deployments.find((d) => d.target === 'production' && d.status === 'ready' && !d.current && d.createdAt < prod.createdAt)
  const primary = project.domains[0] ?? project.host

  return (
    <Page>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-center gap-4">
          <ProjectLogo name={project.name} className="size-14" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="display truncate text-3xl leading-9">
                <ProjectName id={project.name} known={project.title} />
              </h1>
              {!live ? <Tag>{t('deploy.noProduction')}</Tag> : live.status === 'ready' ? <LiveBadge /> : <DeployStatus status={live.status} className="text-xs" />}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
              {/* Production's address, once there's a production deployment: until then it answers nothing. */}
              {live && (
                <>
                  <a href={`https://${primary}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline">
                    {primary}
                    <ArrowUpRight className="size-3.5 text-muted-foreground" />
                  </a>
                  <span aria-hidden className="h-3.5 w-px bg-input" />
                </>
              )}
              <BuiltWith runtime={project.runtime} framework={prod.framework} />
              {!onServer && (
                <>
                  <span aria-hidden className="h-3.5 w-px bg-input" />
                  <span>{project.regions.join(', ')}</span>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" asChild>
            <Link to="/projects/$project/deployments/$id" params={{ project: name, id: prod.id }}>
              {t('deploy.buildLogs')}
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/projects/$project/logs" params={{ project: name }}>
              {t('deploy.runtimeLogs')}
            </Link>
          </Button>
          {live ? (
            <Button asChild>
              <a href={`https://${primary}`} target="_blank" rel="noreferrer">
                {t('projects.visit')}
                <ArrowUpRight />
              </a>
            </Button>
          ) : (
            latest && (
              <Button asChild>
                <a href={`https://${latest.url}`} target="_blank" rel="noreferrer">
                  {latest.target === 'preview' ? t('deploy.visitPreview') : t('deploy.visitDeployment')}
                  <ArrowUpRight />
                </a>
              </Button>
            )
          )}
        </div>
      </div>

      {onServer && <DiskNotice project={name} className="mb-8" />}
      {building && <Building name={name} d={building} now={now} />}

      <section aria-labelledby="day-title" className="mb-8">
        <SectionTitle
          id="day-title"
          action={
            <Link to="/projects/$project/observability" params={{ project: name }} className={sectionLink}>
              {t('nav.observability')}
            </Link>
          }
        >
          {t('projects.lastDay')}
        </SectionTitle>
        <Panel className="@container overflow-hidden">
          <Suspense fallback={<StatsSkeleton className="p-5" />}>
            <Last24Hours name={name} site={project.runtime === 'static'} />
          </Suspense>
        </Panel>
      </section>

      {!live ? (
        <NotInProduction name={name} domains={domains} git={project.git ?? null} latest={latest} building={building} now={now} onPromote={(d) => actions.open('promote', d)} />
      ) : (
        <section aria-labelledby="prod-title" className="mb-8">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 id="prod-title" className="title">
              {t('deploy.production')}
            </h2>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="-my-1">
                  {t('deploy.actions')} <ChevronDown className="text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem disabled={!prod.current} onSelect={() => actions.open('redeploy', prod)}>
                  {t('deploy.redeploy')}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!previous} onSelect={() => previous && actions.open('rollback', previous)}>
                  {previous ? t('deploy.rollbackTo', { id: previous.id }) : t('deploy.rollbackNoPrevious')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => copyText(`https://${prod.url}`, t)}>{t('deploy.copyDeploymentUrl')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Panel className="grid overflow-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <dl className="grid content-start gap-x-6 gap-y-5 p-5 sm:grid-cols-2">
              <Detail label={t('deploy.deployment')} className="sm:col-span-2">
                <Copyable text={prod.url} mono={false} />
              </Detail>
              <Detail label={t('nav.domains')} className="sm:col-span-2">
                <ul className="flex flex-col gap-1">
                  {domains.map((d) => (
                    <li key={d} className="flex min-w-0 items-center gap-1.5">
                      <a href={`https://${d}`} target="_blank" rel="noreferrer" className="truncate font-medium hover:underline">
                        {d}
                      </a>
                      <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
                    </li>
                  ))}
                </ul>
              </Detail>
              <Detail label={t('deploy.status')}>
                <DeployStatus status={prod.status} />
              </Detail>
              <Detail label={t('projects.deployed')}>
                <span className="flex items-center gap-2" title={dateTime(prod.createdAt, i18n.language)}>
                  {prod.creator && <PersonAvatar handle={prod.creator} />}
                  {ago(prod.createdAt, now, i18n.language)}
                </span>
              </Detail>
              <Detail label={t('deploy.source')} className="sm:col-span-2">
                {prod.git ? (
                  <span className="flex min-w-0 items-center gap-1.5">
                    <GitCommitHorizontal className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{prod.git.message}</span>
                  </span>
                ) : prod.source.command ? (
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-mono text-xs">{prod.source.command}</span>
                  </span>
                ) : project.git ? (
                  <Link to="/projects/$project/settings" params={{ project: name }} hash="git" className="flex min-w-0 items-center gap-1.5 underline-offset-4 hover:underline" title={t('projects.branch', { branch: project.git.branch })}>
                    <GithubMark className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{project.git.repo}</span>
                  </Link>
                ) : onServer && name === DASHBOARD_PROJECT ? (
                  t('deploy.forkrailItself')
                ) : (
                  <Link to="/projects/$project/settings" params={{ project: name }} hash="git" className="flex w-fit items-center gap-1.5 font-medium text-signal-ink underline-offset-4 hover:underline">
                    <GithubMark className="size-4 text-muted-foreground" />
                    {t('projects.connect')}
                  </Link>
                )}
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  <Link to="/projects/$project/deployments/$id" params={{ project: name, id: prod.id }} className="font-mono hover:underline">
                    {prod.id}
                  </Link>
                  {prod.git && <span className="ml-2">{prod.git.repo}</span>}
                </span>
              </Detail>
              <Detail label={t(onServer ? 'deploy.resources' : 'deploy.function')}>
                {prod.runtime === 'static' ? (
                  <>
                    {t('deploy.none')}
                    <span className="mt-0.5 block text-xs text-muted-foreground">{prod.staticFiles ? t(onServer ? 'deploy.staticFileCountServer' : 'deploy.staticFileCountCloud', { count: prod.staticFiles.files }) : t(onServer ? 'deploy.staticServedAsIs' : 'deploy.staticServedByRouters')}</span>
                  </>
                ) : (
                  <>
                    {t(onServer ? 'deploy.maxMemoryAndDuration' : 'deploy.memoryAndDuration', { memory: prod.memoryMb, seconds: prod.maxDurationS })}
                    <span className="mt-0.5 block text-xs text-muted-foreground">{t(onServer ? 'deploy.memoryAndTimeout' : prod.concurrent ? 'deploy.concurrentCompute' : 'deploy.oneRequestPerWorker')}</span>
                  </>
                )}
              </Detail>
              {!onServer && (
                <Detail label={t('deploy.regions')}>
                  {Object.keys(prod.versions).map((region) => (
                    <span key={region} className="block">
                      {region}
                    </span>
                  ))}
                </Detail>
              )}
            </dl>
            <div className={PREVIEW_FRAME}>
              <Suspense fallback={<PreviewSkeleton />}>
                <Preview name={name} id={prod.id} />
              </Suspense>
            </div>
          </Panel>
          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Info className="size-3.5 shrink-0" />
            {onServer && name === DASHBOARD_PROJECT ? (
              t('deploy.dashboardUpgrade')
            ) : (
              <>
                <Trans t={t} i18nKey="deploy.updateProductionHint" components={{ command: <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground" /> }} />
              </>
            )}
          </p>
        </section>
      )}

      <section aria-labelledby="line-title" className="mb-8">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <h2 id="line-title" className="title">
              {t('deploy.deploymentLine')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('deploy.deploymentLineHint')}</p>
          </div>
          <Link to="/projects/$project/deployments" params={{ project: name }} className={sectionLink}>
            {t('deploy.allDeployments', { count: deployments.length })}
          </Link>
        </div>
        <Panel className="px-5 pt-3 pb-4">
          <TrackMap deployments={deployments} now={now} />
        </Panel>
      </section>

      <Suspense fallback={<BarListsSkeleton />}>
        <RoutesAndCountries name={name} />
      </Suspense>

      <p className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
        <Dot className="text-neutral" />
        {t('projects.created', { when: dateTime(project.createdAt, i18n.language) })}
      </p>
      {actions.dialogs}
    </Page>
  )
}

/** A deployment building now, with a way to its log. */
function Building({ name, d, now }: { name: string; d: Deployment; now: number }) {
  const { t, i18n } = useTranslation()
  return (
    <Link
      to="/projects/$project/deployments/$id"
      params={{ project: name, id: d.id }}
      className="group mb-8 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-warning-soft px-5 py-3 text-sm ring-1 ring-warning/30 transition-colors hover:ring-warning/60"
    >
      <DeployStatus status="building" showLabel={false} />
      <span className="font-medium">{d.target === 'production' ? t('deploy.buildingProduction') : t('deploy.buildingPreview')}</span>
      <span className="font-mono text-xs text-muted-foreground">{d.id}</span>
      <span className="text-muted-foreground">{t('deploy.buildStarted', { when: ago(d.createdAt, now, i18n.language) })}</span>
      <span className="ml-auto text-sm font-medium underline-offset-4 group-hover:underline">{t('deploy.watchBuild')}</span>
    </Link>
  )
}

/**
 * Production's place on the overview while nothing is in production: only previews so far, or
 * production deployments waiting for Promote. The project's domains answer nothing yet (the
 * routers' DEPLOYMENT_NOT_FOUND), so they're named, not linked, beside the ways there: promote
 * the newest ready deployment, deploy with --prod, or push to the production branch.
 */
function NotInProduction({
  name,
  domains,
  git,
  latest,
  building,
  now,
  onPromote,
}: {
  name: string
  domains: string[]
  git: { branch: string } | null
  latest: Deployment | undefined
  building: Deployment | undefined
  now: number
  onPromote: (d: Deployment) => void
}) {
  const { t, i18n } = useTranslation()
  const command = `forkrail deploy --project ${name} --prod`
  const waiting = latest?.target === 'production'
  const ways = [
    latest && t(waiting ? 'deploy.promoteWaitingDeploymentAction' : 'deploy.promoteLatestPreviewAction'),
    git && t('deploy.pushBranchAction', { branch: git.branch }),
    t('deploy.terminalDeployAction'),
  ].filter((way): way is string => !!way)
  const how = building?.target === 'production'
    ? t('deploy.productionBuildingHint', { count: domains.length })
    : t('deploy.productionDeployHint', { count: domains.length, actions: new Intl.ListFormat(i18n.language, { type: 'disjunction' }).format(ways) })
  return (
    <section aria-labelledby="prod-title" className="mb-8">
      <h2 id="prod-title" className="title mb-3">
        {t('deploy.production')}
      </h2>
      <Panel className={cn('grid overflow-hidden', latest && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]')}>
        <div className="flex min-w-0 flex-col gap-5 p-5">
          <div>
            <p className="font-semibold">{t('deploy.noProductionYet')}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {how}
            </p>
          </div>
          <dl className="grid content-start gap-x-6 gap-y-5">
            <Detail label={t('nav.domains')}>
              <ul className="flex flex-col gap-1">
                {domains.map((d) => (
                  <li key={d} className="flex min-w-0 items-center gap-2 text-muted-foreground" title={t('projects.domain', { domain: d })}>
                    <span className="truncate">{d}</span>
                    <Tag className="h-5 px-1.5 text-2xs">{t('deploy.notLive')}</Tag>
                  </li>
                ))}
              </ul>
            </Detail>
            {latest && (
              <Detail label={waiting ? t('deploy.waitingForPromote') : t('deploy.latestPreview')}>
                <Copyable text={`https://${latest.url}`} display={latest.url} mono={false} className="max-w-full" />
                <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                  <Link to="/projects/$project/deployments/$id" params={{ project: name, id: latest.id }} className="shrink-0 font-mono hover:underline">
                    {latest.id}
                  </Link>
                  <span aria-hidden>·</span>
                  <span className="shrink-0" title={dateTime(latest.createdAt, i18n.language)}>
                    {ago(latest.createdAt, now, i18n.language)}
                  </span>
                  {latest.git && (
                    <>
                      <span aria-hidden>·</span>
                      <span className="truncate" title={latest.git.message}>
                        {latest.git.message.split('\n')[0]}
                      </span>
                    </>
                  )}
                </span>
              </Detail>
            )}
          </dl>
          {latest && (
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => onPromote(latest)}>
                <Rocket />
                {t('deploy.promoteProduction')}
              </Button>
              <Button variant="outline" asChild>
                <a href={`https://${latest.url}`} target="_blank" rel="noreferrer">
                  {waiting ? t('deploy.visitDeployment') : t('deploy.visitPreview')}
                  <ArrowUpRight />
                </a>
              </Button>
            </div>
          )}
          <div className="rounded-xl border bg-code px-3 py-2.5 font-mono text-xs leading-relaxed">
            <p className="flex items-center justify-between gap-2">
              <span className="min-w-0 break-words">
                <span className="text-subtle select-none">$ </span>
                {command}
              </span>
              <Copyable text={command} display={<></>} className="shrink-0" mono={false} />
            </p>
          </div>
        </div>
        {latest && (
          <div className={PREVIEW_FRAME}>
            <Suspense fallback={<PreviewSkeleton />}>
              <Preview name={name} id={latest.id} empty={t('deploy.previewNothingYet')} />
            </Suspense>
          </div>
        )}
      </Panel>
    </section>
  )
}

/** A project nothing was deployed to yet: how to deploy it. */
function EmptyProject({ name, title, createdAt, git, now }: { name: string; title?: string; createdAt: number; git: string | null; now: number }) {
  const { t, i18n } = useTranslation()
  const commands = [
    { text: `forkrail deploy --project ${name}`, label: t('deploy.preview') },
    { text: `forkrail deploy --project ${name} --prod`, label: t('deploy.production') },
  ]
  return (
    <Page>
      <div className="mb-8 flex min-w-0 items-center gap-4">
        <ProjectLogo name={name} className="size-14" />
        <div className="min-w-0">
          <h1 className="display truncate text-3xl leading-9">
            <ProjectName id={name} known={title} />
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('deploy.projectCreatedNoDeployment', { when: ago(createdAt, now, i18n.language) })}</p>
        </div>
      </div>
      <Panel className="grid gap-6 p-6 lg:grid-cols-2">
        <div className="min-w-0">
          <h2 className="title">{t('deploy.deployFromTerminal')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('deploy.terminalProjectFolder')}</p>
          <div className="mt-4 rounded-xl border bg-code px-3 py-2.5 font-mono text-xs leading-relaxed">
            {commands.map((c) => (
              <p key={c.text} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className="text-subtle select-none">$ </span>
                  {c.text}
                </span>
                <Copyable text={c.text} display={<span className="text-xs text-muted-foreground">{c.label}</span>} mono={false} />
              </p>
            ))}
          </div>
        </div>
        <div className="min-w-0 lg:border-l lg:pl-6">
          <h2 className="title">{t('deploy.deployOnPush')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {git ? t('deploy.gitConnectedAutoDeploy', { repo: git }) : t('deploy.connectGitAutoDeploy')}
          </p>
          {!git && (
            <Button variant="outline" className="mt-4" asChild>
              <Link to="/projects/$project/settings" params={{ project: name }} search={{ section: 'git' }}>
                <GithubMark />
                {t('projects.connect')}
              </Link>
            </Button>
          )}
        </div>
      </Panel>
    </Page>
  )
}

/** Serving production right now: the signal colour, with its lamp. */
function LiveBadge() {
  const { t } = useTranslation()
  return (
    <Tag tone="signal" className="gap-1.5">
      <Dot className="size-1.5 text-signal-mark" pulse />
      {t('deploy.live')}
    </Tag>
  )
}

/** What production shows at the project's address: a screenshot of a page, an API's answer. */
function Preview({ name, id, empty }: { name: string; id: string; empty?: string }) {
  const { t } = useTranslation()
  // By the deployment: after a promote or a rollback, the new production's own look.
  const { data } = useSuspenseQuery(q.preview(name, id))
  const now = useNow(data.now, 5_000)
  // Just ended: the routers are picking it up, and it's asked for again in a moment.
  if (data.soon) return <PreviewSkeleton />
  if (!data.preview) return <p className="p-5 text-sm text-muted-foreground">{empty ?? t('deploy.previewUntilProduction')}</p>
  return <DeploymentPreview project={name} preview={data.preview} now={now} />
}

function Last24Hours({ name, site }: { name: string; site: boolean }) {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.observability(name, '24h'))
  const { obs } = data
  const errPct = obs.totals.requests ? (obs.totals.errors / obs.totals.requests) * 100 : 0
  return (
    <div className="grid grid-cols-2 @2xl:grid-cols-4">
      <Stat
        className="border-b px-5 py-4 @2xl:border-b-0"
        label={t('projects.requests')}
        value={compactFor(obs.totals.requests, i18n.language)}
        sub={<Sparkline values={obs.series.map((x) => x.ok + x.client + x.server)} className="mt-2 h-7" label={t('deploy.requestsPerHour')} />}
      />
      <Stat
        className="border-b border-l px-5 py-4 @2xl:border-b-0"
        label={t('projects.serverErrors')}
        value={rate(errPct)}
        sub={t('deploy.requestsAnswered5xx', { count: obs.totals.errors, formatted: compactFor(obs.totals.errors, i18n.language) })}
        tone={errPct >= 1 ? 'error' : undefined}
      />
      <Stat className="px-5 py-4 @2xl:border-l" label={t('deploy.p75Duration')} value={ms(obs.totals.p75Ms)} sub={`p95 ${ms(obs.totals.p95Ms)} · p50 ${ms(obs.totals.p50Ms)}`} />
      {site ? (
        <Stat className="border-l px-5 py-4" label={t('deploy.dataSent')} value={bytes(obs.totals.bytesOut)} sub={t(onServer ? 'deploy.dataFromFiles' : 'deploy.dataFromRouters')} />
      ) : onServer ? (
        <MemoryStat name={name} />
      ) : (
        <Stat className="border-l px-5 py-4" label={t('deploy.coldStarts')} value={pct(obs.totals.coldPct, 1)} sub={t('deploy.functionRequestsShare')} />
      )}
    </div>
  )
}

/** On a server, where an app's memory is what there's little of: what it used as it answered, of its limit. */
function MemoryStat({ name }: { name: string }) {
  const { t } = useTranslation()
  const totals = useQuery(q.functionStats(name, '24h')).data?.stats.totals
  return <Stat className="border-l px-5 py-4" label={t('deploy.memory')} value={totals?.memoryMb != null ? `${num(totals.memoryMb)} MB` : '—'} sub={totals?.configuredMb ? t('deploy.averageMemoryWithLimit', { memory: totals.configuredMb }) : t('deploy.averageResponseMemory')} />
}

function RoutesAndCountries({ name }: { name: string }) {
  const { t, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.observability(name, '24h'))
  const { obs } = data
  const regions = i18n.language === 'zh-CN' ? new Intl.DisplayNames(i18n.language, { type: 'region', fallback: 'none' }) : null
  const regionName = (code: string) => !code || code === '-'
    ? t('deploy.unknownCountry')
    : (/^[A-Z]{2}$/.test(code) ? regions?.of(code) : undefined) ?? countryName(code)
  return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title={t('deploy.busiestRoutes')}
            description={t('projects.lastDay')}
            actions={
              <Link to="/projects/$project/observability" params={{ project: name }} className={sectionLink}>
                {obs.routes.length > 8 ? t('deploy.allRoutes', { count: obs.routes.length }) : t('nav.observability')}
              </Link>
            }
          />
          <div className="p-2">
            <BarList items={obs.routes.slice(0, 8).map((r) => ({ key: r.route, label: <span className="font-mono text-xs">{r.route}</span>, value: r.requests, extra: `p95 ${ms(r.p95Ms)}` }))} />
          </div>
        </Panel>
        <Panel>
          <PanelHeader title={t('deploy.requestCountries')} description={t('deploy.requestCountriesDescription')} />
          <div className="p-2">
            <BarList
              items={obs.countries.slice(0, 8).map((c) => ({
                key: c.key,
                label: (
                  <span className="flex items-center gap-2">
                    <span aria-hidden>{flag(c.key)}</span>
                    {regionName(c.key)}
                  </span>
                ),
                value: c.value,
              }))}
            />
          </div>
        </Panel>
      </div>
  )
}

/** The whole overview before the project arrives: its name is known from the address. */
function OverviewSkeleton({ name }: { name: string }) {
  const { t } = useTranslation()
  return (
    <Page>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <ProjectLogo name={name} className="size-14" />
          <div className="min-w-0">
            <h1 className="display truncate text-3xl leading-9">
              <ProjectName id={name} />
            </h1>
            <Bone className="mt-2 w-56 opacity-60" />
          </div>
        </div>
        <div className="flex gap-2">
          {['w-24', 'w-28', 'w-16'].map((w) => (
            <Skeleton key={w} className={`h-9 ${w} rounded-full`} />
          ))}
        </div>
      </div>
      <h2 className="mb-3 title">{t('projects.lastDay')}</h2>
      <Panel className="mb-8 p-5">
        <StatsSkeleton />
      </Panel>
      <h2 className="mb-3 title">{t('deploy.production')}</h2>
      <Panel className="mb-8 grid overflow-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <DetailsSkeleton count={7} className="p-5" />
        <div className={PREVIEW_FRAME}>
          <PreviewSkeleton />
        </div>
      </Panel>
      <BarListsSkeleton />
    </Page>
  )
}
