import { copyText } from '#/lib/clipboard'
import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { ArrowUpRight, Check, ChevronRight, CircleX, Ellipsis, Link2, Minus, RotateCcw, Rocket, ShieldCheck, Trash2, Undo2, X } from 'lucide-react'

import { deletable, productionMove, useDeploymentActions } from '#/components/actions'
import { Copyable, Detail, NotFoundPage, Page, Tag, runtimeLabel } from '#/components/common'
import { DeploymentPreview, PREVIEW_FRAME, PreviewSkeleton } from '#/components/deployment-preview'
import { ResourcesTab, Section, contents, hasResources, useNextBuild } from '#/components/deployment-resources'
import { NextBuildLine, nextServerLabel } from '#/components/next-build-view'
import { FrameworkName } from '#/components/logos'
import { LogsExplorer } from '#/components/logs-explorer'
import { madeBy } from '#/components/deployments-table'
import { PersonAvatar } from '#/components/project-logo'
import { projectTitle } from '#/components/project-name'
import { SourceView } from '#/components/source-view'
import { FixWithAI } from '#/components/fix-with-ai'
import { DeployStatus, Dot } from '#/components/status'
import { Button } from '#/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { createShareLink, q } from '#/lib/api'
import { toast } from 'sonner'
import { buildView, useBuildLog } from '#/lib/build'
import { buildDefaults } from '#/lib/build-settings'
import { missingValues } from '#/lib/build-hints'
import { PRESETS } from '#/lib/presets'
import type { BuildLine, BuildStep, Deployment } from '#/lib/data/types'
import { ago, bytes, dateTime, ms, useNow } from '#/lib/format'
import { onServer } from '#/lib/place'
import { cn } from '#/lib/utils'
import { Bone, PanelSkeleton, StatsSkeleton } from '#/components/skeletons'

/** The page's tabs; `show` opens one of Resources' sections (a link from the Overview's summary). */
const TABS = ['overview', 'logs', 'resources', 'source'] as const
type Tab = (typeof TABS)[number]
type Search = { tab?: Exclude<Tab, 'overview'>; show?: string }

export const Route = createFileRoute('/_app/projects/$project/deployments/$id')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    ...(TABS.includes(search.tab as Tab) && search.tab !== 'overview' ? { tab: search.tab as Search['tab'] } : {}),
    ...(typeof search.show === 'string' && /^[a-z]{1,20}$/.test(search.show) ? { show: search.show } : {}),
  }),
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(q.deployment(params.project, params.id))
  },
  head: ({ params, matches }) => ({ meta: [{ title: `${params.id} – ${projectTitle(matches, params.project)} – forkrail` }] }),
  pendingComponent: DeploymentPending,
  component: DeploymentPage,
})

function DeploymentPage() {
  const { project, id } = Route.useParams()
  const search = Route.useSearch()
  useSuspenseQuery(q.deployment(project, id))
  const { data } = useQuery({
    ...q.deployment(project, id),
    refetchInterval: (query) => (inProgress(query.state.data?.deployment.status) ? 1_500 : false),
  })
  // Once it ends or goes live, what the rest of the page shows of the project (its address, its icon) is read again.
  const client = useQueryClient()
  const standing = data ? `${data.deployment.status}:${data.deployment.current ? 1 : 0}` : ''
  const seen = useRef(standing)
  useEffect(() => {
    if (seen.current && standing && seen.current !== standing) {
      void client.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'deployment' })
      // Another server may still answer from up to 5 s before (`routes` in state.ts), and the names are then kept a minute: read once more.
      setTimeout(() => void client.invalidateQueries({ queryKey: ['project-names'] }), 6_000)
    }
    seen.current = standing
  }, [standing, client])
  const now = useNow(data?.now ?? Date.now(), 1_000)
  // The project's production deployment, which decides between promote and rollback.
  const { data: all } = useQuery(q.deployments(project))
  const actions = useDeploymentActions()
  if (!data) return <NotFoundPage />
  return <DeploymentView data={data} now={now} all={all?.deployments} actions={actions} search={search} />
}

function DeploymentView({
  data,
  now,
  all,
  actions,
  search,
}: {
  data: NonNullable<Awaited<ReturnType<NonNullable<ReturnType<typeof q.deployment>['queryFn']>>>>
  now: number
  all: Deployment[] | undefined
  actions: ReturnType<typeof useDeploymentActions>
  search: Search
}) {
  const { project, id } = Route.useParams()
  const { t, i18n } = useTranslation()
  const { deployment: d, domains, record } = data
  // A Next.js deployment's build, from its manifest (null for any other, or where it can't be read).
  const { build: next } = useNextBuild(d)
  const resourceContents = contents(d, record, t, next)
  const took = d.readyAt ? d.readyAt - d.createdAt : inProgress(d.status) ? now - d.createdAt : null
  const live = d.current
  const move = productionMove(d, all?.find((x) => x.current))
  // A tab that would be empty isn't offered: logs and source belong to a published deployment.
  const tabs: { value: Tab; label: string }[] = [
    { value: 'overview', label: t('nav.overview') },
    ...(d.status === 'ready' ? [{ value: 'logs' as const, label: t('nav.logs') }] : []),
    ...(hasResources(d, record) ? [{ value: 'resources' as const, label: t('deploy.resources') }] : []),
    ...(d.status === 'ready' ? [{ value: 'source' as const, label: t('deploy.sourceCode') }] : []),
  ]
  const tab: Tab = tabs.some((t) => t.value === search.tab) ? search.tab! : 'overview'

  return (
    <Page>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="display flex flex-wrap items-baseline gap-x-3 text-3xl leading-9">
            {t('deploy.deployment')} <span className="font-mono text-xl font-medium text-muted-foreground">{d.id}</span>
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Tag>{d.target === 'production' ? t('deploy.production') : t('deploy.preview')}</Tag>
            {live && <Tag tone="signal">{t('deploy.current')}</Tag>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {move === 'promote' && (
            <Button variant="outline" onClick={() => actions.open('promote', d)}>
              <Rocket />
              {t('deploy.promote')}
            </Button>
          )}
          {move === 'rollback' && (
            <Button variant="outline" onClick={() => actions.open('rollback', d)}>
              <Undo2 />
              {t('deploy.rollback')}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={t('deploy.moreActions')}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem disabled={d.status !== 'ready'} onSelect={() => actions.open('redeploy', d)}>
                <RotateCcw />
                {t('deploy.redeploy')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={d.status !== 'ready'} onSelect={() => copyText(`https://${d.url}`, t)}>{t('deploy.copyUrl')}</DropdownMenuItem>
              <DropdownMenuItem
                disabled={d.status !== 'ready'}
                onSelect={async () => {
                  // A link for someone outside the team: it opens this deployment until it's taken back (Settings → Deployment Protection).
                  try {
                    const { url } = await createShareLink({ data: { host: d.url, deployment: d.id } })
                    if (!await copyText(url, t)) return
                    toast.success(t('deploy.shareLinkCopied'), { description: t('deploy.shareLinkHint') })
                  } catch (e) {
                    toast.error(t('deploy.shareLinkFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
                  }
                }}
              >
                <Link2 />
                {t('deploy.share')}
              </DropdownMenuItem>
              {d.remote && (d.status === 'building' || d.status === 'queued') && (
                <DropdownMenuItem variant="destructive" onSelect={() => actions.open('cancel', d)}>
                  <CircleX />
                  {t('deploy.cancelDeployment')}
                </DropdownMenuItem>
              )}
              {deletable(d) && (
                <DropdownMenuItem variant="destructive" onSelect={() => actions.open('delete', d)}>
                  <Trash2 />
                  {t('deploy.delete')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {d.status === 'ready' && (
            <Button asChild>
              <a href={`https://${d.url}`} target="_blank" rel="noreferrer">
                {t('projects.visit')}
                <ArrowUpRight />
              </a>
            </Button>
          )}
        </div>
      </div>

      <section className="mb-4 overflow-hidden rounded-2xl bg-card shadow-card">
        {/* As on the project's overview: the details, then what the deployment shows beside them (below on a phone). */}
        <div className={cn(d.status === 'ready' && 'grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]')}>
        <dl className={cn('grid grid-cols-2 content-start gap-x-6 gap-y-6 p-5', d.status !== 'ready' && 'md:grid-cols-4')}>
          <Detail label={t('deploy.status')}>
            <DeployStatus status={d.status} />
          </Detail>
          <Detail label={t('projects.deployed')}>
            <span className="flex items-center gap-2" title={dateTime(d.createdAt, i18n.language)}>
              {d.creator && <PersonAvatar handle={d.creator} />}
              {ago(d.createdAt, now, i18n.language)}
            </span>
          </Detail>
          <Detail label={t('projects.duration')}>
            <span className="tnum">{took !== null ? ms(took) : '—'}</span>
            {inProgress(d.status) && <span className="text-muted-foreground">{' '}{t('deploy.andCounting')}</span>}
          </Detail>
          <Detail label={t('deploy.environment')}>
            {d.target === 'production' ? t('deploy.production') : t('deploy.preview')}
            {d.promoted && !d.promotedFrom && <span className="block text-xs text-muted-foreground">{t('deploy.firstPreview')}</span>}
            {d.promotedFrom && (
              <span className="block text-xs text-muted-foreground">
                <Trans t={t} i18nKey="deploy.promotedFromPreview" values={{ id: d.promotedFrom }} components={{ id: <Link to="/projects/$project/deployments/$id" params={{ project, id: d.promotedFrom }} className="font-mono hover:underline" /> }} />
              </span>
            )}
          </Detail>
          <Detail label={t('nav.domains')} className="col-span-2">
            {d.status === 'ready' ? <Copyable text={`https://${d.url}`} display={d.url} className="max-w-full" /> : <span className="text-muted-foreground">{inProgress(d.status) ? t('deploy.publishedDomainPending') : t('deploy.neverPublished')}</span>}
            {/* Its branch's address, while this is the branch's newest preview. Only the name itself is a link. */}
            {d.status === 'ready' &&
              (record?.hosts ?? [])
                .filter((h) => h !== d.url && h.includes('-git-'))
                .map((h) => (
                  <span key={h} className="mt-1 flex min-w-0">
                    <DomainLink host={h} title={t('deploy.latestBranchPreviewHint')} />
                  </span>
                ))}
            {/* The domains that serve it now: production's, or a branch's that follow it. */}
            {domains
              .filter((dom) => dom.serves === d.id && !dom.wildcard)
              .map((dom) => (
                <span key={dom.name} className="mt-1 flex min-w-0">
                  <DomainLink host={dom.name} />
                </span>
              ))}
          </Detail>
          <Detail label={t('deploy.source')} className="col-span-2">
            {d.git ? (
              <span className="block truncate">
                {d.git.message} <span className="font-mono text-xs text-muted-foreground">{d.git.sha}</span>
              </span>
            ) : d.source.command ? (
              <span className="block truncate font-mono text-xs">{d.source.command}</span>
            ) : (
              <span className="block">{d.via === 'hook' ? madeBy(d, t) : t('deploy.commandLine')}</span>
            )}
            <span className="block text-xs text-muted-foreground">
              {d.via === 'hook' && !d.redeployOf && (d.git || d.source.command) && `${madeBy(d, t)} · `}
              {d.redeployOf ? (
                <>
                  <Trans t={t} i18nKey="deploy.redeployOf" values={{ id: d.redeployOf }} components={{ id: <Link to="/projects/$project/deployments/$id" params={{ project, id: d.redeployOf }} className="font-mono text-signal-ink hover:underline" /> }} />
                  {' · '}
                </>
              ) : record?.sameSourceAs ? (
                <>
                  <Trans t={t} i18nKey="deploy.sameFilesAs" values={{ id: record.sameSourceAs }} components={{ id: <Link to="/projects/$project/deployments/$id" params={{ project, id: record.sameSourceAs }} className="font-mono hover:underline" /> }} />
                  {' · '}
                </>
              ) : d.source.kind === 'same-source' ? (
                t('deploy.sameProductionNewRuntime')
              ) : d.source.machine ? (
                t('deploy.fromMachine', { machine: d.source.machine }) + ' · '
              ) : null}
              {d.source.packageSha && <>{t('deploy.packageSha', { sha: d.source.packageSha })}</>}
            </span>
          </Detail>
        </dl>
        {d.status === 'ready' && (
          <div className={PREVIEW_FRAME}>
            <Suspense fallback={<PreviewSkeleton />}>
              <Preview project={project} id={d.id} />
            </Suspense>
          </div>
        )}
        </div>
        {d.status === 'error' && (
          <div className="flex flex-wrap items-start gap-x-3 gap-y-2.5 border-t bg-error-soft px-5 py-3.5 text-sm">
            <CircleX className="mt-0.5 size-4 shrink-0 text-error" />
            <div className="min-w-0 flex-1 basis-60">
              <p className="font-medium">{d.redeployOf && !d.remote ? t('deploy.publishingFailed') : t('deploy.buildFailed')}</p>
              {d.error && <p className="mt-0.5 font-mono text-xs break-words text-muted-foreground">{localizeError(d.error, i18n.language)}</p>}
            </div>
            <FixWithAI d={d} envKeys={record?.envKeys} className="max-sm:ml-7" />
          </div>
        )}
        {d.status === 'canceled' && (
          <div className="flex items-start gap-3 border-t bg-muted/60 px-5 py-3.5 text-sm">
            <CircleX className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <p className="font-medium">{t('deploy.canceledBeforePublish')}</p>
          </div>
        )}
      </section>

      {tabs.length > 1 && (
        <nav aria-label={t('deploy.deployment')} className="scroll-thin -mx-1 mb-5 flex gap-1 overflow-x-auto border-b px-1">
          {tabs.map((t) => (
            <Link
              key={t.value}
              to="/projects/$project/deployments/$id"
              params={{ project, id }}
              search={{ tab: t.value === 'overview' ? undefined : t.value }}
              activeOptions={{ includeSearch: true, explicitUndefined: true }}
              replace
              className={cn(
                'relative -mb-px inline-flex h-10 shrink-0 items-center rounded-t-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
                'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-signal after:opacity-0 after:transition-opacity',
                tab === t.value && 'text-foreground after:opacity-100',
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      )}

      {tab === 'logs' && (
        <div className="overflow-hidden rounded-2xl border bg-background">
          <LogsExplorer key={d.id} project={project} start={{ deployment: d.id }} embedded />
        </div>
      )}

      {tab === 'resources' && <ResourcesTab key={search.show ?? ''} d={d} record={record} focus={search.show} />}

      {tab === 'source' && (
        <section className="overflow-hidden rounded-2xl bg-card shadow-card">
          <div className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
            <span className="title">{t('deploy.sourceCode')}</span>
            <span className="text-xs text-muted-foreground">{t('deploy.sourceAsDeployed')}</span>
          </div>
          <SourceView id={d.id} entry={d.entry} git={d.git} />
        </section>
      )}

      {tab === 'overview' && (
      <div className="flex flex-col gap-4">
        <BuildSection d={d} now={now} />

        <Section title={t('deploy.deploymentSummary')} defaultOpen right={onServer && d.runtime !== 'static' ? undefined : <span className="text-xs text-muted-foreground">{d.runtime === 'static' ? t('deploy.filesOnly') : t('deploy.regionCount', { count: Object.keys(d.versions).length })}</span>}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5 p-5 md:grid-cols-4">
            <Detail label={d.framework && d.framework !== 'Other' ? t('deploy.framework') : t('deploy.runtime')}>
              {next ? (
                <NextBuildLine b={next} />
              ) : d.runtime !== 'static' && !d.memoryMb ? (
                // Its build says so, once it's done.
                '—'
              ) : d.next ? (
                <>
                  <FrameworkName name={`Next.js ${d.next.version}`} markClassName="size-4" />
                  <span className="block text-xs text-muted-foreground">{d.next.server ? nextServerLabel(d.next.server, t) : runtimeLabel(d.runtime, d.framework)}</span>
                </>
              ) : (
              <>
              {d.framework && d.framework !== 'Other' ? <FrameworkName name={d.framework} markClassName="size-4" /> : d.runtime === 'static' ? t('deploy.staticSite') : runtimeLabel(d.runtime, d.framework)}
              <span className="block font-mono text-xs text-muted-foreground">
                {d.runtime === 'static'
                  ? t('deploy.staticSite')
                  : d.outline
                    ? runtimeLabel(d.runtime, d.framework)
                    : d.functions?.length
                      ? d.functions[0].startsWith('/')
                        ? t('deploy.runtimeWithRoutes', { runtime: runtimeLabel(d.runtime, d.framework), routes: t(onServer ? 'deploy.routeCount' : 'deploy.functionCount', { count: d.functions.length }) })
                        : t('deploy.routesInApi', { routes: t(onServer ? 'deploy.routeCount' : 'deploy.functionCount', { count: d.functions.length }) })
                      : d.framework && d.framework !== 'Other'
                        ? `${runtimeLabel(d.runtime, d.framework)} · ${d.entry}`
                        : d.entry}
              </span>
              </>
              )}
            </Detail>
            <Detail label={t(onServer ? 'deploy.resources' : 'deploy.function')}>
              {d.runtime === 'static' ? (
                <>
                  {t('deploy.none')}
                  <span className="block text-xs text-muted-foreground">{t(onServer ? 'deploy.staticServedAsIs' : 'deploy.staticServedByRouters')}</span>
                </>
              ) : (
                <>
                  {d.memoryMb ? t(onServer ? 'deploy.maxMemoryAndDuration' : 'deploy.memoryAndDuration', { memory: d.memoryMb, seconds: d.maxDurationS }) : '—'}
                  <span className="block text-xs text-muted-foreground">{t(onServer ? 'deploy.memoryAndTimeout' : d.concurrent ? 'deploy.concurrentRequests' : 'deploy.oneRequestPerWorker')}</span>
                </>
              )}
            </Detail>
            {d.runtime === 'static' ? (
              <Detail label={t('deploy.files')}>
                <span className="tnum">{d.staticFiles ? `${d.staticFiles.files} · ${bytes(d.staticFiles.bytes)}` : '—'}</span>
                <span className="block text-xs text-muted-foreground">{[onServer ? '' : t('deploy.inEachBucket'), record ? t('deploy.sourceSha', { sha: record.sourceSha }) : ''].filter(Boolean).join(' · ')}</span>
              </Detail>
            ) : (
              <Detail label={t('deploy.package')}>
                <span className="tnum">{d.packageBytes ? bytes(d.packageBytes) : '—'}</span>
                <span className="block text-xs text-muted-foreground">
                  {onServer ? 'zip' : 'zip, arm64'}{record ? ` · ${t('deploy.sourceSha', { sha: record.sourceSha })}` : ''}
                  {d.staticFiles ? ` · ${t('deploy.staticFileCount', { count: d.staticFiles.files })}` : ''}
                </span>
              </Detail>
            )}
          </dl>
          {/* What it holds, each a way into its section of the Resources tab. */}
          {(resourceContents.length > 0 || d.skewProtection) && (
            <div className="border-t px-5 py-4">
              <p className="text-xs font-medium text-muted-foreground">{t('deploy.deploymentContents')}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {resourceContents.map((c, i) => (
                  <Link
                    key={`${c.id}:${i}`}
                    to="/projects/$project/deployments/$id"
                    params={{ project, id }}
                    search={{ tab: 'resources', show: c.id }}
                    className="group inline-flex h-7 items-center gap-1 rounded-full border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:border-foreground/25 hover:bg-muted/60"
                  >
                    {c.text}
                    <ChevronRight className="size-3.5 text-subtle transition-transform group-hover:translate-x-0.5" />
                  </Link>
                ))}
                {d.skewProtection && (
                  <span className="inline-flex h-7 items-center gap-1 rounded-full border bg-background px-2.5 text-xs font-medium text-foreground" title={t('deploy.skewProtectionHint')}>
                    <ShieldCheck className="size-3.5 text-success" />
                    {t('deploy.skewProtection')}
                  </span>
                )}
              </div>
            </div>
          )}
          {record && (
            <div className="grid gap-x-6 gap-y-5 border-t p-5 md:grid-cols-2">
              <Detail label={t('deploy.urls')}>
                {record.hosts.map((h) => (
                  <span key={h} className="block truncate">
                    {h}
                  </span>
                ))}
              </Detail>
              <Detail label={t('nav.env')}>
                {record.envKeys.length ? (
                  <span className="flex flex-wrap gap-1.5">
                    {record.envKeys.map((k) => (
                      <code key={k} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs">
                        {k}
                      </code>
                    ))}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{t('deploy.none')}</span>
                )}
              </Detail>
            </div>
          )}
        </Section>
      </div>
      )}
      {actions.dialogs}
    </Page>
  )
}

const inProgress = (s: Deployment['status'] | undefined) => s === 'building' || s === 'queued'

/** A domain that opens in a new tab: only its name and arrow are the link, not the row it sits in. */
function DomainLink({ host, title }: { host: string; title?: string }) {
  return (
    <a href={`https://${host}`} target="_blank" rel="noreferrer" title={title} className="inline-flex min-w-0 max-w-full items-center gap-1 font-medium hover:underline">
      <span className="truncate">{host}</span>
      <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
    </a>
  )
}

/** The build's steps and its log, live while it runs. */
function BuildSection({ d, now }: { d: Deployment; now: number }) {
  const { t, i18n } = useTranslation()
  const has = d.hasBuildLog !== false
  const log = useBuildLog(d.id, has)
  // A redeploy built again from its kept source (in the builder) has every step; one published again, only Publishing.
  const view = log.data ? buildView(log.data.lines, d.status, !!d.redeployOf && !d.remote, now) : null
  const running = inProgress(d.status)
  // Closed once a build is done, unless it failed: opened while it builds, and when it fails.
  const wanted = running || d.status === 'error'
  const [open, setOpen] = useState(wanted)
  useEffect(() => {
    if (wanted) setOpen(true)
  }, [wanted])
  return (
    <Section
      title={t('deploy.buildLogs')}
      open={open}
      onOpenChange={setOpen}
      right={
        view && view.lines.length > 0 ? (
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {running ? <Dot className="text-warning" pulse /> : d.status === 'error' ? <Dot className="text-error" /> : d.status === 'canceled' ? <Dot className="text-neutral" /> : <Dot className="text-success" />}
            <span className="tnum">{ms(view.elapsedMs)}</span>
          </span>
        ) : null
      }
    >
      {!has ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">{t('deploy.noBuildLog')}</p>
      ) : log.isError ? (
        <p className="px-5 py-6 text-sm text-error">{localizeError((log.error as Error).message, i18n.language)}</p>
      ) : !view ? (
        <div className="p-5">
          <PanelSkeleton rows={4} />
        </div>
      ) : view.lines.length === 0 ? (
        <p className="px-5 py-6 text-sm text-muted-foreground">
          {d.status === 'queued' ? t('deploy.queuedBuildLog') : running ? t('deploy.waitingBuildLog') : t('deploy.missingBuildLog')}
        </p>
      ) : (
        <>
          {d.status === 'error' && <MissingValuesHint d={d} lines={view.lines} />}
          <div className="grid gap-5 p-5 lg:grid-cols-[240px_minmax(0,1fr)]">
            <ol className="relative self-start">
              {view.steps.map((s, i) => (
                <StepRow key={s.name} step={s} last={i === view.steps.length - 1} />
              ))}
            </ol>
            <BuildLog lines={view.lines} building={running} />
          </div>
        </>
      )}
    </Section>
  )
}

/**
 * A failed build whose tools asked for a key or token it didn't get (lib/build-hints.ts): where to
 * add it, or, when the build script deploys something else first (a database's schema), how to
 * build the app alone.
 */
function MissingValuesHint({ d, lines }: { d: Deployment; lines: BuildLine[] }) {
  const { t } = useTranslation()
  // The log's last lines, and the error the deployment ended with (it repeats the failing step's last words).
  const names = missingValues([...lines.map((l) => l.text), d.error ?? ''])
  if (!names.length) return null
  const slug = PRESETS.find((p) => p.name === d.framework)?.slug
  const own = slug ? buildDefaults(slug).own.build : ''
  const link = 'font-medium text-foreground underline underline-offset-4 hover:no-underline'
  return (
    <div className="mx-5 mt-5 rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-sm">
      <p className="font-medium">
        {t('deploy.missingBuildValues', { count: names.length })}{' '}
        {names.map((n, i) => (
          <span key={n}>
            {i > 0 && ', '}
            <code className="font-mono text-xs">{n}</code>
          </span>
        ))}
      </p>
      <p className="mt-1 text-muted-foreground">
        <Trans
          t={t}
          i18nKey={own ? 'deploy.buildMissingValuesHintExample' : 'deploy.buildMissingValuesHint'}
          values={{ example: own }}
          components={{
            env: <Link to="/projects/$project/environment-variables" params={{ project: d.project }} className={link} />,
            settings: <Link to="/projects/$project/settings" params={{ project: d.project }} search={{ section: 'build' }} hash="build-output" className={link} />,
            command: <code className="font-mono text-xs text-foreground" />,
          }}
        />
      </p>
    </div>
  )
}

const BUILD_STEP_KEYS: Record<string, string> = {
  "Preparing": 'deploy.stepPreparing',
  "Installing dependencies": 'deploy.stepDependencies',
  "Building": 'deploy.stepBuilding',
  "Packaging": 'deploy.stepPackaging',
  "Publishing": 'deploy.stepPublishing',
}

function StepRow({ step, last }: { step: BuildStep; last: boolean }) {
  const { t } = useTranslation()
  const icon =
    step.status === 'done' ? (
      <span className="flex size-5 items-center justify-center rounded-full bg-success-soft text-success">
        <Check className="size-3" strokeWidth={3} />
      </span>
    ) : step.status === 'running' ? (
      <span className="flex size-5 items-center justify-center rounded-full bg-warning-soft">
        <Dot className="text-warning" pulse />
      </span>
    ) : step.status === 'failed' ? (
      <span className="flex size-5 items-center justify-center rounded-full bg-error-soft text-error">
        <X className="size-3" strokeWidth={3} />
      </span>
    ) : step.status === 'skipped' ? (
      <span className="flex size-5 items-center justify-center rounded-full border border-dashed text-subtle">
        <Minus className="size-3" />
      </span>
    ) : (
      <span className="flex size-5 items-center justify-center">
        <span className="size-2 rounded-full border-2 border-neutral" />
      </span>
    )
  return (
    <li className="relative flex items-start gap-3 pb-4 last:pb-1">
      {!last && <span aria-hidden className="absolute top-6 bottom-0 left-[9.5px] w-px bg-border" />}
      <span className="relative z-10 bg-card">{icon}</span>
      <div className="flex min-w-0 flex-1 items-baseline justify-between gap-2 pt-px">
        <span className={cn('text-sm', step.status === 'waiting' ? 'text-subtle' : step.status === 'skipped' ? 'text-muted-foreground' : 'text-foreground')}>{Object.hasOwn(BUILD_STEP_KEYS, step.name) ? t(BUILD_STEP_KEYS[step.name]) : step.name}</span>
        <span className="tnum shrink-0 text-xs text-muted-foreground">{step.status === 'skipped' ? t('deploy.skipped') : step.ms !== null ? ms(step.ms) : ''}</span>
      </div>
    </li>
  )
}

function BuildLog({ lines, building }: { lines: BuildLine[]; building: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [follow, setFollow] = useState(true)
  useEffect(() => {
    if (follow && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [lines.length, follow])
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border bg-code">
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget
          setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24)
        }}
        className="scroll-thin max-h-[460px] min-h-[240px] overflow-auto py-3 font-mono text-xs leading-[1.75]"
        aria-live={building ? 'polite' : undefined}
      >
        {lines.map((l, i) =>
          l.level === 'step' ? (
            <div key={i} className={cn('flex gap-4 px-4 font-sans text-xs font-semibold text-foreground', i > 0 && 'mt-2 border-t pt-2')}>
              <span className="tnum w-12 shrink-0 text-right font-mono font-normal text-subtle select-none">{(l.t / 1000).toFixed(2)}s</span>
              <span>{l.text}</span>
            </div>
          ) : (
          <div key={i} className="flex gap-4 px-4 hover:bg-muted/60">
            <span className="tnum w-12 shrink-0 text-right text-subtle select-none">{(l.t / 1000).toFixed(2)}s</span>
            <span
              className={cn(
                'min-w-0 break-words whitespace-pre-wrap',
                l.level === 'muted' && 'text-muted-foreground',
                l.level === 'error' && 'text-error',
                l.level === 'warn' && 'text-warning',
              )}
            >
              {l.text}
            </span>
          </div>
          ),
        )}
        {building && (
          <div className="flex gap-4 px-4">
            <span className="w-12 shrink-0" />
            <span className="inline-block h-4 w-2 translate-y-0.5 animate-pulse bg-foreground/70" />
          </div>
        )}
      </div>
    </div>
  )
}

function DeploymentPending() {
  const { t } = useTranslation()
  const { id } = Route.useParams()
  return (
    <Page>
      <div className="mb-6">
        <h1 className="display flex flex-wrap items-baseline gap-x-3 text-3xl leading-9">
          {t('deploy.deployment')} <span className="font-mono text-xl font-medium text-muted-foreground">{id}</span>
        </h1>
        <Bone className="mt-3 w-56 opacity-60" />
      </div>
      <div className="mb-6 rounded-2xl bg-card shadow-card p-5">
        <StatsSkeleton count={8} />
      </div>
      <div className="mb-3">
        <Bone className="w-32" />
      </div>
      <PanelSkeleton rows={4} />
    </Page>
  )
}

/** What the deployment shows at its address, looked at the first time this page is opened, then kept. */
function Preview({ project, id }: { project: string; id: string }) {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.preview(project, id))
  const now = useNow(data.now, 5_000)
  // Just ended: the routers are picking it up, and it's asked for again in a moment.
  if (data.soon) return <PreviewSkeleton />
  if (!data.preview) return <p className="p-5 text-sm text-muted-foreground">{t('deploy.previewNothingYet')}</p>
  return <DeploymentPreview project={project} preview={data.preview} now={now} />
}
