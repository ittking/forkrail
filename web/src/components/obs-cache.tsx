import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { keepPreviousData, useQuery, useSuspenseQuery } from '#/lib/react-query'

import { q } from '#/lib/api'
import type { Range } from '#/lib/data/types'
import { num, pct } from '#/lib/format'
import { cn } from '#/lib/utils'
import { CacheResults, CacheStore } from './cache-view'
import { Meter } from './common'
import { ProjectCell, TD, TH, TR, TablePanel, shareOf, useFirstRows } from './observability-tabs'

/**
 * What the routers' response cache did: its split over time, the paths (a
 * project's) or projects it had the most say in, and for a Next.js project
 * what's kept. Purging is in the project's Settings → Caches.
 */
export function CacheTab({ project, range }: { project?: string; range: Range }) {
  const { t } = useTranslation()
  // The first window's numbers come with the page (drawn on the server as they hydrate); a later window's load with the last ones shown.
  const [first] = useState(range)
  useSuspenseQuery(q.cachePaths(project, first))
  useSuspenseQuery(q.cacheSplit(project, first))
  const { data, isFetching } = useQuery({ ...q.cachePaths(project, range), placeholderData: keepPreviousData })
  const rows = data?.stats.recorded ? data.stats.paths : []
  const table = useFirstRows(rows)
  return (
    <div className="flex flex-col gap-4">
      <CacheResults project={project} range={range} />
      {rows.length > 0 && (
        <div className={cn('transition-opacity', isFetching && 'opacity-80')}>
          <TablePanel
            title={project ? t('observe.paths') : t('nav.projects')}
            description={project ? t('observe.cachePaths') : t('observe.cacheProjects')}
            actions={
              project ? (
                <Link to="/projects/$project/settings" params={{ project }} search={{ section: 'caches' }} className="text-sm font-medium text-muted-foreground hover:text-foreground">
                  {t('observe.purgeCache')}
                </Link>
              ) : undefined
            }
            footer={table.footer}
            head={
              <>
                <th className={TH}>{project ? t('observe.path') : t('projects.project')}</th>
                <th className={TH}>{t('observe.requests')}</th>
                <th className={cn(TH, 'w-[200px]')}>{t('observe.fromCache')}</th>
                <th className={TH}>{t('observe.hit')}</th>
                <th className={TH}>{t('observe.stale')}</th>
                <th className={TH}>{t('observe.miss')}</th>
              </>
            }
          >
            {table.shown.map((r) => {
              const served = shareOf(r.served, r.requests)
              return (
                <tr key={r.path} className={TR}>
                  <td className={cn(TD, 'max-w-[320px] truncate')} title={r.path}>
                    {project ? <span className="font-mono text-xs">{r.path}</span> : <ProjectCell name={r.path} tab="cache" />}
                  </td>
                  <td className={cn(TD, 'font-medium text-foreground')}>{num(r.requests)}</td>
                  <td className={TD}>
                    <span className="flex items-center justify-end gap-2.5">
                      <Meter value={served} max={100} className="w-20" />
                      <span className="w-12 text-right">{pct(served, 1)}</span>
                    </span>
                  </td>
                  <td className={TD}>{num(r.hit)}</td>
                  <td className={TD}>{num(r.stale)}</td>
                  <td className={TD}>{num(r.miss)}</td>
                </tr>
              )
            })}
          </TablePanel>
        </div>
      )}
      {project && <CacheStore project={project} />}
    </div>
  )
}
