import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
/*
 * A project's routing, in its CDN section (cdn-section.tsx): the order every
 * request goes through (the router's, in crates/router/src/proxy.rs) and what
 * each step answered over the last day. Redirects and Routing rules are the
 * project's own bulk redirects and routing rules, which change without a
 * redeploy, each a tab of the section.
 */

import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { Link, useHydrated } from '@tanstack/react-router'
import { useQuery } from '#/lib/react-query'
import { ArrowRight, Box, CornerDownRight, Database, FileText, Globe, Shield, Signpost, SquareFunction, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import { q } from '#/lib/api'
import type { RoutingVersions } from '#/lib/routing'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'
import { Panel, PanelHeader, Tag, runtimeLabel, sectionLink } from './common'
import { routingCount } from './routing-view'
import { counted } from './staged'

/** A tab's own heading: what it is, and its actions. */
export function TabHeader({ title, description, actions }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {title && <h2 className="title text-base">{title}</h2>}
        {description && <p className={cn('max-w-xl text-sm text-muted-foreground', title && 'mt-1')}>{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/**
 * Where a rule the router logged came from, from its name (crates/common/src/rules): the
 * project's own lists, the deployment's vercel.json, or its framework's routes
 * (`TanStack Start's routes[2]`), so a count is never shown apart from what made it.
 */
export function ruleOrigin(rule: string, t?: TFunction): { name: string; from: string } {
  if (rule === 'project bulk redirects') return { name: t?.('routing.bulkRedirects') ?? 'Bulk redirects', from: t?.('routing.project') ?? 'Project' }
  const own = /^project rule "(.*)"$/.exec(rule)
  if (own) return { name: own[1], from: t?.('routing.routingRules') ?? 'Routing rules' }
  if (rule === 'bulk redirects') return { name: t?.('routing.bulkRedirects') ?? 'Bulk redirects', from: 'vercel.json' }
  const framework = /^(.+)'s routes\[(\d+)\]$/.exec(rule) ?? /^(.+)'s route$/.exec(rule)
  if (framework) {
    const number = framework[2] ? Number(framework[2]) + 1 : null
    return { name: number === null ? (t?.('routing.route') ?? 'Route') : (t?.('routing.routeNumber', { number }) ?? `Route ${number}`), from: framework[1] }
  }
  if (rule === 'domain') return { name: t?.('routing.domainRedirect') ?? 'Domain redirect', from: t?.('nav.domains') ?? 'Domains' }
  return { name: rule, from: 'vercel.json' }
}

/** How many are live, and whether changes wait to be published. */
function liveState(v: RoutingVersions | undefined, set: 'redirects' | 'routes', t: TFunction, language: string) {
  if (!v) return { live: null as number | null, staged: false }
  const live = v.versions.find((x) => x.id === v.live)?.count ?? 0
  return { live, staged: !!v.staging, text: live ? t('routing.itemsLive', { items: counted(set, live, t, language) }) : t('routing.noneYet') }
}

type Step = {
  key: string
  icon: LucideIcon
  title: string
  description: ReactNode
  tags?: ReactNode
  requests?: number
  link?: ReactNode
  quiet?: boolean
}

export function RoutingOverview({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const number = (n: number) => n.toLocaleString(i18n.language)
  const compactNumber = (n: number) => (n < 10_000 ? number(n) : new Intl.NumberFormat(i18n.language, { notation: 'compact', maximumSignificantDigits: 3 }).format(n))
  // The page draws what it has once it's in the browser: the server may render before the data
  // arrives and the browser after, and the two must start out the same.
  const hydrated = useHydrated()
  const traffic = useQuery(q.routingTraffic(project))
  const edge = useQuery(q.cdnOverview(project, '24h'))
  const redirects = useQuery(q.routingVersions(project, 'redirects'))
  const rules = useQuery(q.routingVersions(project, 'routes'))
  const summary = useQuery(q.project(project))
  const production = hydrated ? summary.data?.project.production : undefined
  const deployment = useQuery({ ...q.deployment(project, production ?? ''), enabled: !!production })
  const trafficData = hydrated ? traffic.data : undefined
  const deploymentData = hydrated ? deployment.data : undefined

  const steps = trafficData?.steps ?? {}
  const d = deploymentData?.deployment
  const config = deploymentData?.record?.config as Record<string, unknown> | undefined
  const bulkPath = typeof config?.bulkRedirectsPath === 'string' ? config.bulkRedirectsPath : null
  const ownRules = routingCount(config)
  const top = trafficData?.rules ?? []
  // A framework's routes come with its build, not its vercel.json: named when one of them answered
  // today, or when the deployment has routes and a framework but its vercel.json has none.
  const answeredBy = top.map((row) => ruleOrigin(row.rule).from).find((source) => !['vercel.json', 'Project', 'Routing rules', 'Domains'].includes(source))
  const frameworkRoutes = answeredBy ?? (d?.routing && !ownRules && d.framework ? d.framework : null)
  const hasFunction = !!d && d.runtime !== 'static'
  const r = liveState(hydrated ? redirects.data : undefined, 'redirects', t, i18n.language)
  const ru = liveState(hydrated ? rules.data : undefined, 'routes', t, i18n.language)
  const loading = <span className="text-subtle">…</span>

  const manage = (to: '/projects/$project/cdn/redirects' | '/projects/$project/cdn/rules', label: string) => (
    <Link to={to} params={{ project }} className={cn(sectionLink, 'inline-flex items-center gap-1')}>
      {label} <ArrowRight className="size-3" />
    </Link>
  )
  const staged = <Tag tone="warning">{t('routing.unpublished')}</Tag>

  // The edge cache is a step only on an install with CloudFront in front of its routers.
  const atEdge = hydrated && !!edge.data?.cdn?.edge
  const list: Step[] = [
    ...(atEdge
      ? [
          {
            key: 'edge',
            icon: Globe,
            title: t('routing.edgeCache'),
            description: t('routing.edgeCacheStep'),
            requests: edge.data?.cdn?.totals.hits ?? 0,
          },
        ]
      : []),
    {
      key: 'firewall',
      icon: Shield,
      title: t('nav.firewall'),
      description: t('routing.firewallStep'),
      requests: steps.firewall ?? 0,
    },
    {
      key: 'project_bulk',
      icon: CornerDownRight,
      title: t('routing.bulkRedirects'),
      description: t('routing.bulkRedirectsStep'),
      tags: (
        <>
          <Tag tone={r.live ? 'signal' : 'plain'}>{r.text ?? loading}</Tag>
          {r.staged && staged}
        </>
      ),
      requests: steps.project_bulk ?? 0,
      link: manage('/projects/$project/cdn/redirects', r.live ? t('routing.manage') : t('routing.addRedirects')),
    },
    {
      key: 'project_rules',
      icon: Signpost,
      title: t('routing.routingRules'),
      description: t('routing.routingRulesStep'),
      tags: (
        <>
          <Tag tone={ru.live ? 'signal' : 'plain'}>{ru.text ?? loading}</Tag>
          {ru.staged && staged}
        </>
      ),
      requests: steps.project_rules ?? 0,
      link: manage('/projects/$project/cdn/rules', ru.live ? t('routing.manage') : t('routing.addRules')),
    },
    {
      key: 'deployment',
      icon: FileText,
      title: t('routing.deploymentRoutes'),
      description: production ? t('routing.deploymentRoutesStep') : t('routing.noProductionDeployment'),
      tags: production && (
        <>
          {!deploymentData ? (
            <Tag>{loading}</Tag>
          ) : (
            <>
              {ownRules > 0 && (
                <Tag>
                  <span className="font-mono">vercel.json</span> · {counted('routes', ownRules, t, i18n.language)}
                </Tag>
              )}
              {frameworkRoutes && <Tag>{t('routing.frameworkRoutes', { framework: frameworkRoutes })}</Tag>}
              {bulkPath && (
                <Tag>
                  <Trans i18nKey="routing.bulkRedirectSource" components={{ source: <span className="font-mono" /> }} values={{ source: bulkPath }} />
                </Tag>
              )}
              {!ownRules && !frameworkRoutes && !bulkPath && <Tag>{t('routing.none')}</Tag>}
            </>
          )}
        </>
      ),
      requests: (steps.bulk ?? 0) + (steps.rules ?? 0) + (steps.external ?? 0),
      link: production && (
        <Link to="/projects/$project/deployments/$id" params={{ project, id: production }} className={cn(sectionLink, 'inline-flex items-center gap-1')}>
          {production} <ArrowRight className="size-3" />
        </Link>
      ),
    },
    {
      key: 'static',
      icon: Box,
      title: t('routing.staticFiles'),
      description: d?.staticFiles ? t('routing.fileCount', { count: d.staticFiles.files, number: number(d.staticFiles.files) }) : t('routing.noStaticFiles'),
      requests: steps.static ?? 0,
      quiet: !!d && !d.staticFiles,
    },
    ...(hasFunction || !d
      ? [
          {
            key: 'cache',
            icon: Database,
            title: t('routing.serverCache'),
            description: t(onServer ? 'routing.serverCacheStep' : 'routing.serverCacheAwsStep'),
            requests: steps.cache ?? 0,
          },
          {
            key: 'function',
            icon: SquareFunction,
            title: t(onServer ? 'routing.app' : 'routing.function'),
            description: d ? <>{runtimeLabel(d.runtime, d.framework, t)}{d.framework && <> · {d.framework}</>}{' · '}{t('routing.fallbackStep')}</> : t('routing.fallbackStep'),
            requests: steps.function ?? 0,
          },
        ]
      : []),
    {
      key: 'router',
      icon: TriangleAlert,
      title: hasFunction ? t('routing.routerAnswer') : t('routing.notFound'),
      description: hasFunction ? t('routing.routerStep') : t('routing.notFoundStep'),
      requests: steps.router ?? 0,
    },
  ]

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Panel>
        <PanelHeader title={t('routing.routingOrder')} description={t('routing.routingOrderHint')} />
        <ol className="px-5 py-2">
          {list.map((s, i) => (
            <li key={s.key} className="relative flex gap-4 py-4">
              {i < list.length - 1 && <span aria-hidden className="absolute top-12 bottom-[-0.5rem] left-[15px] w-px bg-border" />}
              <span
                className={cn(
                  'relative z-[1] flex size-8 shrink-0 items-center justify-center rounded-full border bg-card text-muted-foreground',
                  (s.requests ?? 0) > 0 && 'border-signal-line bg-signal-soft text-signal-ink',
                )}
              >
                <s.icon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className={cn('text-sm font-medium', s.quiet ? 'text-muted-foreground' : 'text-foreground')}>
                    <span className="mr-1.5 font-mono text-xs text-subtle">{i + 1}</span>
                    {s.title}
                  </p>
                  {/* Only a step that answered something has a number: a column of zeros says nothing. */}
                  {(s.requests ?? 0) > 0 && (
                    <p className="text-sm tabular-nums text-foreground" title={t('routing.requestsLastDay', { count: s.requests ?? 0, number: number(s.requests ?? 0) })}>
                      {compactNumber(s.requests ?? 0)}
                    </p>
                  )}
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">{s.description}</p>
                {(s.tags || s.link) && (
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">{s.tags}</div>
                    {s.link}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
        {traffic.isError && <p className="border-t px-5 py-3 text-xs text-error">{t('routing.requestCountsFailed', { error: localizeError((traffic.error as Error).message, i18n.language) })}</p>}
      </Panel>

      <div className="grid gap-6">
        <Panel>
          <PanelHeader title={t('routing.mostUsedRules')} description={t('routing.lastDay')} />
          {top.length === 0 ? (
            <p className="px-5 py-6 text-sm text-muted-foreground">{trafficData ? t('routing.noRulesUsed') : '…'}</p>
          ) : (
            <ul className="divide-y">
              {top.map((row) => {
                const o = ruleOrigin(row.rule, t)
                return (
                  <li key={row.rule} className="flex items-center justify-between gap-3 px-5 py-2.5" title={row.rule}>
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate text-sm text-foreground">{o.name}</span>
                      <Tag className="h-5 shrink-0 px-1.5 text-2xs">{o.from}</Tag>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground" title={t('routing.requestCount', { count: row.requests, number: number(row.requests) })}>
                      {compactNumber(row.requests)}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          <div className="border-t px-5 py-3">
            <Link to="/projects/$project/logs" params={{ project }} search={{ view: 'all' }} className={cn(sectionLink, 'inline-flex items-center gap-1')}>
              {t('routing.seeRuleLogs')} <ArrowRight className="size-3" />
            </Link>
          </div>
        </Panel>
      </div>
    </div>
  )
}
