import { copyText } from '#/lib/clipboard'
/*
 * A project's Git repository, in its settings: connect one of the repositories
 * the install's GitHub App was given on GitHub, or see and change the one
 * connected. Once connected every push deploys, through forkrail's control
 * function (server/control.ts), which holds the app's key.
 */

import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { keepPreviousData, useQuery, useQueryClient } from '#/lib/react-query'
import { Check, Copy, ExternalLink, GitBranch, Loader2, Lock, Search } from 'lucide-react'
import { toast } from 'sonner'

import { NoGithubApp } from '#/components/connect-github'
import { RootDirectoryInput } from '#/components/folder-picker'
import { GithubMark } from '#/components/logos'
import { useProjectName } from '#/components/project-name'
import { SaveButton, SettingCard } from '#/components/settings'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Skeleton } from '#/components/ui/skeleton'
import { Switch } from '#/components/ui/switch'
import { connectGitRepo, disconnectGitRepo, q, saveBuildsOnGithub } from '#/lib/api'
import type { GitLink, GitRepo, GitRepos } from '#/lib/data/types'
import { ago } from '#/lib/format'
import { cleanFolder } from '#/lib/git'
import { WORKFLOW_PATH, newWorkflowUrl } from '#/lib/on-github'
import { changesProjects, useRole } from '#/lib/roles'


/** After a change to the project's repository: read what shows it again. */
function useChanged(project: string) {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['settings', project] }),
      client.invalidateQueries({ queryKey: ['project', project] }),
      client.invalidateQueries({ queryKey: ['overview'] }),
    ])
}

export function useDebounced<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** The Git card of a project's settings. */
export function GitRepositoryCard({ project, git, now }: { project: string; git: GitLink | null; now: number }) {
  return git ? <Connected project={project} git={git} now={now} /> : <Connect project={project} />
}

/* ── not connected: find a repository and connect it ─────────── */

function Connect({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const changed = useChanged(project)
  const [text, setText] = useState('')
  const query = useDebounced(text.trim(), 250)
  const role = useRole()
  const may = changesProjects(role)
  // With nothing typed GitHub is asked again: what the app reaches may have changed there a moment ago.
  const { data, isPending, isFetching, error, refetch } = useQuery({ ...q.gitRepos(query, query === ''), placeholderData: keepPreviousData, enabled: may })
  const [connecting, setConnecting] = useState<string | null>(null)

  const connect = async (repo: GitRepo) => {
    setConnecting(repo.fullName)
    try {
      const r = await connectGitRepo({ data: { project, repo: repo.fullName } })
      if (!r.ok) {
        toast.error(t('project.gitConnectFailed', { repo: repo.fullName }), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      await changed()
      toast.success(t('project.gitConnected', { repo: repo.fullName }), { description: t('project.gitConnectToast', { branch: repo.defaultBranch }) })
    } catch (e) {
      toast.error(t('project.gitConnectFailed', { repo: repo.fullName }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setConnecting(null)
    }
  }

  const installUrl = data?.app ? `${data.app.installUrl}?state=${encodeURIComponent(project)}` : ''
  const installed = !!data?.app && data.accounts.length > 0

  return (
    <SettingCard
      id="git"
      title={t('project.gitRepository')}
      description={t('project.gitRepositoryDesc')}
      hint={
        installed ? (
          <>
            {t('project.gitRepoMissing')}{' '}
            <a href={installUrl} className="font-medium text-foreground underline-offset-4 hover:underline">
              {t('project.gitPermissions')}
            </a>
          </>
        ) : (
          t('project.gitDisconnectedHint')
        )
      }
    >
      {!may ? (
        <p className="max-w-2xl text-sm text-muted-foreground">{t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })}</p>
      ) : error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">
          <p className="min-w-0">{t('project.gitListFailed', { error: localizeError((error as Error).message, i18n.language) })}</p>
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            {t('project.retry')}
          </Button>
        </div>
      ) : isPending || !data ? (
        <RepoSkeleton />
      ) : !data.app ? (
        <NoGithubApp from={project} />
      ) : !installed ? (
        <NotInstalled app={data.app} installUrl={installUrl} />
      ) : (
        <div className="max-w-2xl">
          <InputGroup>
            <InputGroupAddon>{isFetching ? <Loader2 className="animate-spin" /> : <Search />}</InputGroupAddon>
            <InputGroupInput value={text} onChange={(e) => setText(e.target.value)} placeholder={t('project.gitSearchPlaceholder')} aria-label={t('project.gitSearch')} autoComplete="off" spellCheck={false} />
          </InputGroup>
          <RepoList data={data} query={query} connecting={connecting} onConnect={connect} />
        </div>
      )}
    </SettingCard>
  )
}

export function NotInstalled({ app, installUrl }: { app: NonNullable<GitRepos['app']>; installUrl: string }) {
  const { t } = useTranslation()
  return (
    <div className="flex max-w-2xl flex-wrap items-center justify-between gap-4 rounded-xl border px-4 py-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm font-medium">{t('project.gitChooseRepos')}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('project.gitInstallHint', { app: app.name })}
        </p>
      </div>
      <Button asChild>
        <a href={installUrl}>
          <GithubMark />
          {t('project.gitInstall')}
        </a>
      </Button>
    </div>
  )
}

/** The repositories found, each with one button: Connect in a project's settings, Import on the New project page. */
export function RepoList({
  data,
  query,
  connecting,
  onConnect,
  label,
  busy,
  limit,
}: {
  data: GitRepos
  query: string
  connecting: string | null
  onConnect: (repo: GitRepo) => void
  label?: string
  busy?: string
  /** At most this many, the most recently pushed (a short list in a small card). */
  limit?: number
}) {
  const { t, i18n } = useTranslation()
  const now = Date.now()
  const repos = limit === undefined ? data.repos : data.repos.slice(0, limit)
  if (!data.repos.length) {
    return (
      <p className="mt-3 rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
        {query ? t('project.gitNoMatch', { query: query }) : t('project.gitNoAccess', { accounts: data.accounts.map((a) => a.login).join(', ') })}
      </p>
    )
  }
  return (
    <>
      <ul className="mt-3 max-h-80 divide-y overflow-y-auto rounded-xl border">
        {repos.map((repo) => {
          const [owner, name] = repo.fullName.split('/')
          return (
            <li key={repo.id} className="flex items-center gap-3 px-4 py-2.5">
              <GithubMark className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5 text-sm">
                  <span className="truncate">
                    <span className="text-muted-foreground">{owner}/</span>
                    <span className="font-medium">{name}</span>
                  </span>
                  {repo.private && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label={t('project.private')} />}
                </p>
                <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                  <GitBranch className="size-3" />
                  {repo.defaultBranch || t('project.gitNoBranch')}
                  {repo.pushedAt ? <span className="ml-1.5">{t('project.gitPushed', { when: ago(repo.pushedAt, now, i18n.language) })}</span> : null}
                </p>
              </div>
              <Button size="sm" variant="outline" disabled={connecting !== null || !repo.defaultBranch} onClick={() => onConnect(repo)}>
                {connecting === repo.fullName ? (
                  <>
                    <Loader2 className="animate-spin" />
                    {busy ?? t('project.connecting')}
                  </>
                ) : (
                  label ?? t('project.connect')
                )}
              </Button>
            </li>
          )
        })}
      </ul>
      {data.total > repos.length && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('project.gitRecent', { shown: repos.length, total: data.total })}
        </p>
      )}
    </>
  )
}

export function RepoSkeleton() {
  return (
    <div className="max-w-2xl">
      <Skeleton className="h-9 w-full rounded-lg" />
      <div className="mt-3 divide-y rounded-xl border">
        {['w-40', 'w-52', 'w-36'].map((w) => (
          <div key={w} className="flex items-center gap-3 px-4 py-3">
            <Skeleton className="size-4 rounded-full" />
            <Skeleton className={`h-4 ${w}`} />
            <Skeleton className="ml-auto h-7 w-20 rounded-lg" />
          </div>
        ))}
      </div>
    </div>
  )
}

/* ── connected: the repository, its production branch, disconnect ── */

function Connected({ project, git, now }: { project: string; git: GitLink; now: number }) {
  const { t, i18n } = useTranslation()
  const changed = useChanged(project)
  const [branch, setBranch] = useState(git.branch)
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const shownName = useProjectName(project)
  const wanted = branch.trim()

  const saveBranch = async () => {
    setSaving(true)
    try {
      const r = await connectGitRepo({ data: { project, repo: git.repo, branch: wanted, root: git.root ?? undefined, workspace: git.workspace } })
      if (!r.ok) {
        toast.error(t('project.gitBranchFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      await changed()
      toast.success(t('project.gitBranchSaved'), { description: t('project.gitBranchToast', { branch: wanted }) })
    } catch (e) {
      toast.error(t('project.gitBranchFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  const disconnect = async () => {
    setDisconnecting(true)
    try {
      const r = await disconnectGitRepo({ data: { project } })
      if (!r.ok) {
        toast.error(t('project.gitDisconnectFailed', { repo: git.repo }), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      await changed()
      toast.success(t('project.gitDisconnected', { repo: git.repo }), { description: t('project.gitDisconnectToast') })
      setAsking(false)
    } catch (e) {
      toast.error(t('project.gitDisconnectFailed', { repo: git.repo }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setDisconnecting(false)
    }
  }

  return (
    <SettingCard
      id="git"
      title={t('project.gitConnectedTitle')}
      description={t('project.gitConnectedDesc')}
      hint={t('project.gitCliStillWorks')}
      action={
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          {t('project.disconnect')}
        </Button>
      }
    >
      <div className="flex max-w-2xl items-center gap-3 rounded-xl border px-4 py-3">
        <GithubMark className="size-5 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
            <a href={`https://github.com/${git.repo}`} target="_blank" rel="noreferrer" className="truncate underline-offset-4 hover:underline">
              {git.repo}
            </a>
            {git.private && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label={t('project.private')} />}
            <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {git.connectedBy ? t('project.gitConnectedBy', { when: ago(git.connectedAt, now, i18n.language), name: git.connectedBy }) : t('project.gitConnectedWhen', { when: ago(git.connectedAt, now, i18n.language) })}
          </p>
        </div>
      </div>

      <div className="mt-5 max-w-2xl">
        <label htmlFor="production-branch" className="text-sm font-medium">
          {t('project.gitProductionBranch')}
        </label>
        <p className="mt-1 text-sm text-muted-foreground">{t('project.gitProductionBranchHint')}</p>
        <div className="mt-2 flex items-center gap-2">
          <InputGroup className="max-w-72">
            <InputGroupAddon>
              <GitBranch />
            </InputGroupAddon>
            <InputGroupInput id="production-branch" value={branch} onChange={(e) => setBranch(e.target.value)} className="font-mono text-xs" autoComplete="off" spellCheck={false} />
          </InputGroup>
          <SaveButton dirty={!!wanted && wanted !== git.branch} busy={saving} onClick={() => void saveBranch()} />
        </div>
      </div>

      <Dialog open={asking} onOpenChange={(open) => !open && !disconnecting && setAsking(false)}>
        <DialogContent className="sm:max-w-lg" showCloseButton={!disconnecting}>
          <DialogHeader>
            <DialogTitle>{t('project.gitDisconnectTitle', { repo: git.repo })}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {t('project.gitDisconnectHint', { project: shownName })}
                </p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => setAsking(false)} disabled={disconnecting}>
              {t('project.cancel')}
            </Button>
            <Button type="button" variant="destructive" onClick={() => void disconnect()} disabled={disconnecting}>
              {disconnecting ? (
                <>
                  <Loader2 className="animate-spin" />
                  {t('project.disconnecting')}
                </>
              ) : (
                t('project.disconnect')
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingCard>
  )
}

/* ── where a server's builds run ─────────────────────────────── */

/**
 * On a server of one's own: have GitHub's machines build the project's pushes,
 * so that a small server keeps its processor and memory for the apps. The
 * repository needs a workflow for it, `workflow`, which names this server.
 */
export function BuildsOnGithubCard({ project, git, workflow }: { project: string; git: GitLink; workflow: string }) {
  const { t, i18n } = useTranslation()
  const changed = useChanged(project)
  const role = useRole()
  const may = changesProjects(role)
  const saved = !!git.buildsOnGithub
  const [on, setOn] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const save = async () => {
    setBusy(true)
    try {
      const r = await saveBuildsOnGithub({ data: { project, on } })
      if (!r.ok) {
        toast.error(t('project.gitBuildFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      await changed()
      toast.success(on ? t('project.gitBuildRemote') : t('project.gitBuildLocal'))
    } catch (e) {
      toast.error(t('project.gitBuildFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  const copy = () => {
    void copyText(workflow, t, () => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    })
  }

  return (
    <SettingCard
      id="builds"
      title={t('project.gitBuildOnGithub')}
      description={t('project.gitBuildDesc')}
      hint={may ? t('project.gitBuildHint') : t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })}
      action={may ? <SaveButton dirty={on !== saved} busy={busy} onClick={() => void save()} /> : undefined}
    >
      <label className="flex items-center gap-2.5 text-sm font-medium">
        <Switch checked={on} onCheckedChange={setOn} disabled={!may || busy} aria-label={t('project.gitBuildOnGithub')} />
        {on ? t('project.gitBuildOn') : t('project.gitBuildOff')}
      </label>
      {on && (
        <div className="mt-5 max-w-2xl">
          <p className="text-sm font-medium">{t('project.gitWorkflowTitle')}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('project.gitWorkflowHint', { file: WORKFLOW_PATH })}
          </p>
          <pre className="mt-3 max-h-72 overflow-auto rounded-xl border bg-muted/40 px-4 py-3 font-mono text-xs leading-relaxed">{workflow}</pre>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" asChild>
              <a href={newWorkflowUrl(git.repo, git.branch, workflow)} target="_blank" rel="noreferrer">
                <GithubMark />
                {t('project.gitAddOnGithub')}
              </a>
            </Button>
            <Button size="sm" variant="outline" onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? t('project.copied') : t('project.copy')}
            </Button>
          </div>
        </div>
      )}
    </SettingCard>
  )
}

/* ── the root directory ──────────────────────────────────────── */

/**
 * The folder of the repository that holds the project, and whether its builds
 * get the rest of the repository too (a monorepo's lockfile and shared
 * packages): part of its Git connection.
 */
export function RootDirectoryCard({ project, git }: { project: string; git: GitLink | null }) {
  const { t, i18n } = useTranslation()
  const changed = useChanged(project)
  const [root, setRoot] = useState(git?.root ?? '')
  const [workspace, setWorkspace] = useState(git?.workspace ?? false)
  const may = changesProjects(useRole())
  const [saving, setSaving] = useState(false)
  const wanted = cleanFolder(root)
  // Only with a root directory: the repository's top has nothing outside it.
  const wantedWorkspace = !!wanted && workspace
  const dirty = !!git && (wanted !== (git.root ?? '') || wantedWorkspace !== git.workspace)

  const save = async () => {
    if (!git) return
    setSaving(true)
    try {
      const r = await connectGitRepo({ data: { project, repo: git.repo, branch: git.branch, root: wanted, workspace: wantedWorkspace } })
      if (!r.ok) {
        toast.error(t('project.gitRootFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      await changed()
      toast.success(t('project.gitRootSaved'), { description: wanted ? t('project.gitRootBuild', { folder: wanted }) : t('project.gitRootBuildTop') })
    } catch (e) {
      toast.error(t('project.gitRootFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingCard
      title={t('project.gitRoot')}
      description={t('project.gitRootDesc')}
      hint={git ? t('project.gitRootHint', { repo: git.repo }) : t('project.gitRootNoRepo')}
      action={git ? <SaveButton dirty={dirty} busy={saving} onClick={() => void save()} /> : undefined}
    >
      <RootDirectoryInput value={root} onChange={setRoot} disabled={!git} repo={may ? git?.repo : undefined} branch={git?.branch ?? ''} className="max-w-sm" />
      {git && wanted && <WorkspaceCheckbox id="root-workspace" checked={workspace} onChange={setWorkspace} />}
    </SettingCard>
  )
}

/**
 * "Include files outside the root directory": the whole repository goes to the
 * build, which still runs in the root directory and publishes only it.
 */
export function WorkspaceCheckbox({ id, checked, onChange, disabled, className = 'mt-3' }: { id: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean; className?: string }) {
  const { t } = useTranslation()
  return (
    <div className={`flex items-start gap-2.5 ${className}`}>
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} disabled={disabled} className="mt-0.5" aria-describedby={`${id}-hint`} />
      <div className="grid gap-0.5">
        <label htmlFor={id} className="text-sm">
          {t('project.gitWorkspace')}
        </label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {t('project.gitWorkspaceHint')}
        </p>
      </div>
    </div>
  )
}
