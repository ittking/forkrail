import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'

import { ConnectForm, NoGithubApp } from '#/components/connect-github'
import { RepoSkeleton } from '#/components/git-repository'
import { GithubMark } from '#/components/logos'
import { SettingCard } from '#/components/settings'
import { Button } from '#/components/ui/button'
import { q } from '#/lib/api'
import { NEW_PROJECT } from '#/lib/git'
import { useQuery } from '#/lib/react-query'
import { useRole } from '#/lib/roles'

/** Why connecting GitHub stopped (server/auth.ts), by what it puts in the address. */
const ERRORS: Record<string, string> = {
  owner: 'settings.connectingGithubIsAnOwnerS',
  org: 'settings.thatDidnTStartCheckThe',
  start: 'settings.thatDidnTStartThisServer',
  expired: 'settings.githubSAnswerCameTooLate',
  finish: 'settings.githubMadeTheAppButIts',
}

/**
 * Where GitHub sends someone back after they install forkrail's app on an
 * account, or change which repositories it reaches (the app's setup URL,
 * crates/cli/src/github.rs). Where they came from rides along as `state`: a
 * project's name, and they land back on its Git settings, where the
 * repositories are now listed; or `NEW_PROJECT`, for the New project page.
 *
 * On a server of one's own it's also the page where GitHub is connected.
 */
export const Route = createFileRoute('/_app/settings/git')({
  validateSearch: (search: Record<string, unknown>): { state?: string; error?: string } => ({
    ...(typeof search.state === 'string' ? { state: search.state } : {}),
    ...(typeof search.error === 'string' && Object.hasOwn(ERRORS, search.error) ? { error: search.error } : {}),
  }),
  beforeLoad: async ({ search, context }) => {
    if (search.state === NEW_PROJECT) throw redirect({ to: '/new' })
    if (search.state && /^[a-z0-9-]{1,40}$/.test(search.state)) throw redirect({ to: '/projects/$project/settings', params: { project: search.state }, hash: 'git' })
    if (!(await context.queryClient.ensureQueryData(q.shell())).server) throw redirect({ to: '/' })
  },
  component: Git,
})

function Git() {
  const { t: tr, i18n } = useTranslation()
  const { error: why } = Route.useSearch()
  const role = useRole()
  const may = role === 'Owner' || role === 'Member'
  const { data, isPending, error, refetch } = useQuery({ ...q.gitRepos('', true), enabled: may })
  const again = (
    <div className="flex flex-wrap items-start justify-between gap-4 border-t pt-4">
      <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">{tr('settings.deletedTheAppOnGithubOr')}</p>
      <ConnectForm again />
    </div>
  )
  return (
    <div className="flex flex-col gap-6">
      {why && <p className="rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">{tr(ERRORS[why])}</p>}
      <SettingCard
        title="GitHub"
        description={tr('settings.everyPushToAConnectedRepository')}
        hint={tr('settings.theAppBelongsToYouAnd')}
      >
        {!role ? (
          <RepoSkeleton />
        ) : !may ? (
          <p className="text-sm text-muted-foreground">{tr('settings.whichRepositoriesThisServerReadsIs')}</p>
        ) : error ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">
              <p className="min-w-0">{tr('settings.githubCouldnTBeAsked')} {localizeError(error.message, i18n.language)}</p>
              <Button size="sm" variant="outline" onClick={() => void refetch()}>
                {tr('settings.tryAgain')}
              </Button>
            </div>
            {role === 'Owner' && again}
          </div>
        ) : isPending ? (
          <RepoSkeleton />
        ) : !data.app ? (
          <NoGithubApp />
        ) : (
          <div className="flex max-w-2xl flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <a href={data.app.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-2 text-sm font-medium hover:underline">
                <GithubMark className="size-4 shrink-0" />
                <span className="truncate">{data.app.name}</span>
                <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
              </a>
              <Button asChild size="sm" variant={data.accounts.length ? 'outline' : 'default'}>
                <a href={data.app.installUrl}>{data.accounts.length ? tr('settings.addAnAccount') : tr('settings.installOnGithub')}</a>
              </Button>
            </div>
            {data.accounts.length ? (
              <ul className="divide-y rounded-xl border">
                {data.accounts.map((a) => (
                  <li key={a.login} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium">{a.login}</span>
                      <span className="ml-2 text-muted-foreground">{a.suspended ? tr('settings.suspendedOnGithub') : a.all ? tr('settings.everyRepository') : tr('settings.theRepositoriesChosenOnGithub')}</span>
                    </span>
                    <a href={a.manageUrl} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                      {tr('settings.change')}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{tr('settings.itIsnTInstalledOnA')}</p>
            )}
            {role === 'Owner' && again}
          </div>
        )}
      </SettingCard>
    </div>
  )
}
