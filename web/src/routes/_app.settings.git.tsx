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
  owner: 'Connecting GitHub is an owner’s to do.',
  org: 'That didn’t start. Check the organization’s name as GitHub writes it, and that this server isn’t connected already.',
  start: 'That didn’t start. This server may be connected already: reload the page to see.',
  expired: 'GitHub’s answer came too late, or to another browser. Connect it again.',
  finish: 'GitHub made the app, but its keys didn’t get here. Delete it on GitHub, then connect it again.',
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
  const { error: why } = Route.useSearch()
  const role = useRole()
  const may = role === 'Owner' || role === 'Member'
  const { data, isPending, error, refetch } = useQuery({ ...q.gitRepos('', true), enabled: may })
  const again = (
    <div className="flex flex-wrap items-start justify-between gap-4 border-t pt-4">
      <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">Deleted the app on GitHub, or want it under another account? Make a new one here. Connected projects need it installed again.</p>
      <ConnectForm again />
    </div>
  )
  return (
    <div className="flex flex-col gap-6">
      {why && <p className="rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">{ERRORS[why]}</p>}
      <SettingCard
        title="GitHub"
        description="Every push to a connected repository deploys: its main branch to production, other branches to previews. People on the team can sign in here with their GitHub accounts, too."
        hint="The app belongs to you, and its key stays on this server."
      >
        {!role ? (
          <RepoSkeleton />
        ) : !may ? (
          <p className="text-sm text-muted-foreground">Which repositories this server reads is an owner's or a member's to see.</p>
        ) : error ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">
              <p className="min-w-0">GitHub couldn't be asked: {error.message}</p>
              <Button size="sm" variant="outline" onClick={() => void refetch()}>
                Try again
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
                <a href={data.app.installUrl}>{data.accounts.length ? 'Add an account' : 'Install on GitHub'}</a>
              </Button>
            </div>
            {data.accounts.length ? (
              <ul className="divide-y rounded-xl border">
                {data.accounts.map((a) => (
                  <li key={a.login} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0">
                      <span className="font-medium">{a.login}</span>
                      <span className="ml-2 text-muted-foreground">{a.suspended ? 'suspended on GitHub' : a.all ? 'every repository' : 'the repositories chosen on GitHub'}</span>
                    </span>
                    <a href={a.manageUrl} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                      Change
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">It isn't installed on a GitHub account yet, so no repository can be read. Install it on yours or your organization's.</p>
            )}
            {role === 'Owner' && again}
          </div>
        )}
      </SettingCard>
    </div>
  )
}
