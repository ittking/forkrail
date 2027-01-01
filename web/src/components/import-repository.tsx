/*
 * A project made from a Git repository, on the New project page: choose one of
 * the repositories the install's GitHub App was given, name the project, say
 * which branch is production and (in a monorepo) which folder holds it, add the
 * env vars its build and its app need, and deploy. The control function makes
 * the project connected from the start and builds its production branch at
 * once (server/live.ts, `createProject`); the page then opens that build.
 */

import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { keepPreviousData, useQuery, useQueryClient } from '#/lib/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ArrowLeft, GitBranch, Loader2, Lock, Plus, Rocket, Search, X } from 'lucide-react'
import { toast } from 'sonner'

import { BuildSettingsSection, buildSettingsReady } from '#/components/build-settings'
import { keyProblem, parseDotenv } from '#/components/env-view'
import { RootDirectoryInput } from '#/components/folder-picker'
import { NotInstalled, RepoList, RepoSkeleton, WorkspaceCheckbox, useDebounced } from '#/components/git-repository'
import { GithubMark } from '#/components/logos'
import { NoGithubApp } from '#/components/connect-github'
import { FrameworkSelect } from '#/components/framework-select'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Label } from '#/components/ui/label'
import { localizeError } from '#/i18n/errors'
import { createProjectFromRepo, q } from '#/lib/api'
import { NO_BUILD_SETTINGS, cleanBuildSettings, type BuildSettings } from '#/lib/build-settings'
import { AUTO } from '#/lib/presets'
import type { GitRepo } from '#/lib/data/types'
import { NEW_PROJECT, cleanFolder, folderMissing, freeName } from '#/lib/git'
import { changesProjects, useRole } from '#/lib/roles'
import { localizedProjectNameProblem, projectMemberMessage, slugify } from '#/components/dialogs'

/**
 * The card's body: the repositories to choose from, then the chosen one's form.
 * `onChosen` hears whether one is chosen, so the page can make room for its form;
 * `limit` lists only that many until searched, and `onSearch` hears the search box
 * taken up (a small card grows then).
 */
export function ImportRepository({ onChosen, limit, onSearch }: { onChosen?: (chosen: boolean) => void; limit?: number; onSearch?: () => void }) {
  const [chosen, setChosen] = useState<GitRepo | null>(null)
  const choose = (repo: GitRepo | null) => {
    setChosen(repo)
    onChosen?.(repo !== null)
  }
  return chosen ? <Configure repo={chosen} onBack={() => choose(null)} /> : <Choose onChoose={choose} limit={limit} onSearch={onSearch} />
}

/* ── choose a repository ─────────────────────────────────────── */

function Choose({ onChoose, limit, onSearch }: { onChoose: (repo: GitRepo) => void; limit?: number; onSearch?: () => void }) {
  const { t, i18n } = useTranslation()
  const [text, setText] = useState('')
  const query = useDebounced(text.trim(), 250)
  const role = useRole()
  const may = changesProjects(role)
  // With nothing typed GitHub is asked again: what the app reaches may have changed there a moment ago.
  const { data, isPending, isFetching, error, refetch } = useQuery({ ...q.gitRepos(query, query === ''), placeholderData: keepPreviousData, enabled: may })
  const installUrl = data?.app ? `${data.app.installUrl}?state=${NEW_PROJECT}` : ''
  const installed = !!data?.app && data.accounts.length > 0

  if (!may) return <p className="text-sm text-muted-foreground">{projectMemberMessage(role, t('create.importPermission'), t)}</p>
  if (error) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error/30 bg-error-soft px-4 py-3 text-sm">
        <p className="min-w-0">{t('create.repoListFailed', { error: localizeError((error as Error).message, i18n.language) })}</p>
        <Button size="sm" variant="outline" onClick={() => void refetch()}>
          {t('create.tryAgain')}
        </Button>
      </div>
    )
  }
  if (isPending || !data) return <RepoSkeleton />
  if (!data.app) return <NoGithubApp from={NEW_PROJECT} />
  if (!installed) return <NotInstalled app={data.app} installUrl={installUrl} />
  return (
    <div>
      <InputGroup>
        <InputGroupAddon>{isFetching ? <Loader2 className="animate-spin" /> : <Search />}</InputGroupAddon>
        <InputGroupInput
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={onSearch}
          placeholder={t('create.searchRepos')}
          aria-label={t('create.searchReposLabel')}
          autoComplete="off"
          spellCheck={false}
        />
      </InputGroup>
      <RepoList data={data} query={query} connecting={null} onConnect={onChoose} label={t('create.import')} limit={limit} />
      {limit === undefined && (
        <p className="mt-3 text-xs text-muted-foreground">
          <Trans i18nKey="create.repoMissing" components={{ access: <a href={installUrl} className="font-medium text-foreground underline-offset-4 hover:underline" /> }} />
        </p>
      )}
    </div>
  )
}

/* ── the chosen repository's project ─────────────────────────── */

type Row = { key: string; value: string }

function Configure({ repo, onBack }: { repo: GitRepo; onBack: () => void }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const [owner, repoName] = repo.fullName.split('/')
  const [name, setName] = useState(freeName(slugify(repoName), []))
  const [branch, setBranch] = useState(repo.defaultBranch)
  // The folder typed or chosen; until then it's the one with the app, found in the repository.
  const [folder, setFolder] = useState<string | null>(null)
  const lookedAt = useDebounced(branch.trim(), 400)
  const look = useQuery({ ...q.gitFolders(repo.fullName, lookedAt), enabled: !!lookedAt })
  // Its answer is the branch's in the field: not while another is typed or looked at. One that can't be read leaves the field to type in.
  const looking = !!branch.trim() && (look.isPending || lookedAt !== branch.trim())
  const found = looking ? undefined : look.data
  const root = folder ?? found?.root ?? ''
  const wantedRoot = cleanFolder(root)
  const app = found?.apps.find((a) => a.folder === wantedRoot)
  // On for a project in a folder of its repository, as Vercel has it for new projects.
  const [workspace, setWorkspace] = useState(true)
  const [framework, setFramework] = useState(AUTO)
  const [build, setBuild] = useState<BuildSettings>(NO_BUILD_SETTINGS)
  const [rows, setRows] = useState<Row[]>([{ key: '', value: '' }])
  const [working, setWorking] = useState(false)
  // Another project's id or the name it was renamed to: either would name two projects.
  const titles = useQuery(q.projectTitles()).data ?? {}
  const taken = [...(useQuery(q.projectNames()).data ?? []).map((p) => p.name), ...Object.values(titles)]

  // Not while it's being created: the lists then name this very project, and it isn't taken by another.
  const nameProblem = working ? null : localizedProjectNameProblem(name, taken, t, i18n.language)
  const filled = rows.filter((r) => r.key || r.value)
  const rowProblem = (r: Row, i: number) => {
    if (!r.key && !r.value) return null
    if (!r.key) return t('create.envKeyRequired')
    const keyError = keyProblem(r.key)
    if (keyError) {
      if (keyError === 'Letters, digits and underscores, not starting with a digit.') return t('create.envKeyFormat')
      if (keyError === 'Kept for the platform: AWS_LAMBDA_*, FORKRAIL_*, PATH, HOME, TZ and the like.') return t('create.envKeyReserved')
      return localizeError(keyError, i18n.language)
    }
    if (!r.value) return t('create.envValueRequired', { key: r.key })
    if (rows.findIndex((x) => x.key === r.key) !== i) return t('create.envKeyDuplicate', { key: r.key })
    return null
  }
  const envProblem = rows.map(rowProblem).find((p) => p) ?? null
  const ready = !!name && !nameProblem && !!branch.trim() && !envProblem && buildSettingsReady(build) && !working && (folder !== null || !looking)

  const setRow = (i: number, change: Partial<Row>) => setRows((all) => all.map((r, at) => (at === i ? { ...r, ...change } : r)))
  /** A pasted .env file fills the rows; anything else is pasted as it is. */
  const pasted = (i: number, text: string): boolean => {
    if (!/[\n=]/.test(text)) return false
    const { values } = parseDotenv(text)
    const entries = Object.entries(values)
    if (!entries.length) return false
    setRows((all) => {
      const kept = all.filter((r, at) => at !== i && (r.key || r.value) && !(r.key in values))
      return [...kept, ...entries.map(([key, value]) => ({ key, value }))]
    })
    return true
  }

  const deploy = async () => {
    setWorking(true)
    try {
      const r = await createProjectFromRepo({
        data: {
          project: name,
          repo: repo.fullName,
          branch: branch.trim(),
          root: wantedRoot || undefined,
          workspace: !!wantedRoot && workspace,
          env: Object.fromEntries(filled.map((x) => [x.key, x.value])),
          framework: framework === AUTO ? undefined : framework,
          ...cleanBuildSettings(build),
        },
      })
      if (!r.ok) {
        toast.error(t('create.projectCreateFailed', { name }), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      void client.invalidateQueries()
      if (r.deployment) {
        toast.success(t('create.projectCreated', { name: r.project }), { description: t('create.importBuildStarted', { repo: r.repo, branch: r.branch }) })
        await navigate({ to: '/projects/$project/deployments/$id', params: { project: r.project, id: r.deployment } })
      } else if (r.envError) {
        // The project is there and connected, but the store failed on its variables: nothing was deployed without them.
        toast.warning(t('create.importEnvFailed', { name: r.project }), { description: t('create.importEnvNext', { error: localizeError(r.envError, i18n.language) }), duration: 20_000 })
        await navigate({ to: '/projects/$project/environment-variables', params: { project: r.project } })
      } else {
        // The project is there and connected; only its first build didn't start.
        toast.warning(t('create.importBuildFailed', { name: r.project }), { description: r.deployError ? localizeError(r.deployError, i18n.language) : undefined, duration: 20_000 })
        await navigate({ to: '/projects/$project/settings', params: { project: r.project }, search: { section: 'git' } })
      }
    } catch (e) {
      toast.error(t('create.projectCreateFailed', { name }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setWorking(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) void deploy()
      }}
    >
      <div className="flex items-center gap-3 rounded-xl border px-4 py-3">
        <GithubMark className="size-5 shrink-0" />
        <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
          <span className="truncate">
            <span className="text-muted-foreground">{owner}/</span>
            <span className="font-medium">{repoName}</span>
          </span>
          {repo.private && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label={t('create.private')} />}
        </p>
        <Button type="button" size="sm" variant="ghost" onClick={onBack} disabled={working} aria-label={t('create.chooseAnotherRepo')}>
          <ArrowLeft />
          {t('create.change')}
        </Button>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="import-name">{t('create.projectName')}</Label>
        <Input
          id="import-name"
          value={name}
          onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40))}
          placeholder="my-api"
          aria-invalid={!!nameProblem}
          aria-describedby="import-name-hint"
          autoComplete="off"
          spellCheck={false}
        />
        <p id="import-name-hint" className={`text-xs ${nameProblem ? 'text-error' : 'text-muted-foreground'}`}>
          {nameProblem ?? t('create.projectAddressHint')}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="import-branch">{t('create.productionBranch')}</Label>
          <InputGroup>
            <InputGroupAddon>
              <GitBranch />
            </InputGroupAddon>
            <InputGroupInput id="import-branch" value={branch} onChange={(e) => setBranch(e.target.value)} className="font-mono text-xs" autoComplete="off" spellCheck={false} />
          </InputGroup>
          <p className="text-xs text-muted-foreground">{t('create.productionBranchHint')}</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="import-root">{t('create.rootDirectory')}</Label>
          <RootDirectoryInput id="import-root" value={root} onChange={setFolder} repo={repo.fullName} branch={lookedAt} placeholder={folder === null && looking ? t('create.findingApp') : undefined} />
          <p className="text-xs text-muted-foreground">
            {found && folderMissing(wantedRoot, found)
              ? t('create.rootMissing', { folder: wantedRoot, branch: found.branch })
              : folder === null && wantedRoot
                ? t('create.rootFound')
                : t('create.rootDefault')}
          </p>
        </div>
      </div>
      {wantedRoot && <WorkspaceCheckbox id="import-workspace" checked={workspace} onChange={setWorkspace} disabled={working} className="-mt-1" />}

      <div className="grid gap-2">
        <Label htmlFor="import-framework">{t('create.frameworkPreset')}</Label>
        <FrameworkSelect id="import-framework" value={framework} onChange={setFramework} found={app?.framework} />
        <p className="text-xs text-muted-foreground"><Trans i18nKey="create.frameworkHint" components={{ field: <code className="font-mono text-[0.92em]" /> }} /></p>
      </div>

      <BuildSettingsSection value={build} onChange={setBuild} preset={framework === AUTO && app ? app.framework : framework} disabled={working} idPrefix="import-build" />

      <div className="grid gap-2">
        <Label>{t('nav.env')}</Label>
        <div className="flex flex-col gap-2">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                value={r.key}
                onChange={(e) => setRow(i, { key: e.target.value.toUpperCase().replace(/\s+/g, '_') })}
                onPaste={(e) => {
                  if (pasted(i, e.clipboardData.getData('text'))) e.preventDefault()
                }}
                placeholder={t('create.envKeyPlaceholder')}
                aria-label={t('create.envKeyLabel', { index: i + 1 })}
                aria-invalid={!!rowProblem(r, i) && (!r.key || !!keyProblem(r.key))}
                className="min-w-0 flex-1 font-mono text-xs md:text-xs"
                autoComplete="off"
                spellCheck={false}
              />
              <Input
                value={r.value}
                onChange={(e) => setRow(i, { value: e.target.value })}
                placeholder={t('create.envValuePlaceholder')}
                aria-label={t('create.envValueLabel', { index: i + 1 })}
                className="min-w-0 flex-[1.4] font-mono text-xs md:text-xs"
                autoComplete="off"
                spellCheck={false}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('create.envRemove', { index: i + 1 })}
                onClick={() => setRows((all) => (all.length > 1 ? all.filter((_, at) => at !== i) : [{ key: '', value: '' }]))}
              >
                <X />
              </Button>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={`text-xs ${envProblem ? 'text-error' : 'text-muted-foreground'}`}>
            {envProblem ?? t('create.importEnvHint')}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setRows((all) => [...all, { key: '', value: '' }])}>
            <Plus />
            {t('create.addAnother')}
          </Button>
        </div>
      </div>

      <Button type="submit" disabled={!ready} className="self-start">
        {working ? <Loader2 className="animate-spin" /> : <Rocket />}
        {working ? t('create.creating') : t('create.deploy')}
      </Button>
    </form>
  )
}
