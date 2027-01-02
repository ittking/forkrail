import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Clock, FolderGit2, GitBranch, KeyRound, Loader2, Lock, RefreshCw, Search } from 'lucide-react'
import { spaceRequest } from '#/lib/spaces'
import { useQuery } from '#/lib/react-query'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Skeleton } from './ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'
import { GithubMark } from './logos'

type Repo = {
  repository: string
  repositoryId: number
  branch: string
  description?: string
  language?: string
  private?: boolean
  pushedAt?: number
  authorized?: boolean
  installationId?: number
}
type TokenSource = {
  id: string
  name: string
  login: string
  updated: number
  repos: Repo[]
  error?: 'forbidden' | 'unavailable'
}
type AppSource = {
  id: number
  installationId: number
  account: string
  login: string
  updated: number
  repos: Repo[]
}
type Sources = { tokens: TokenSource[]; apps: AppSource[] }
export type GitHubPick = {
  repository: string
  branch: string
  tokenId?: string
  installationId?: number
  description?: string
  language?: string
  private?: boolean
}
type Entry = {
  key: string
  kind: 'token' | 'app'
  id: string | number
  title: string
  subtitle: string
  repos: Repo[]
  error?: 'forbidden' | 'unavailable'
}

const cardClass =
  'group flex h-full flex-col gap-2.5 rounded-xl border bg-card p-3.5 text-left transition-colors outline-none hover:border-ring/60 hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-60'

function RepoCard({
  repo,
  busy,
  granting,
  onSelect,
}: {
  repo: Repo
  busy: boolean
  granting: boolean
  onSelect: () => void
}) {
  const { i18n } = useTranslation()
  const t = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  return (
    <button type="button" className={cardClass} disabled={busy} aria-busy={granting || undefined} onClick={onSelect}>
      <div className="flex items-start gap-2.5">
        <span className="mt-px grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
          {granting ? <Loader2 className="size-4 animate-spin" /> : <GithubMark className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="break-all text-sm leading-5 font-medium">{repo.repository}</p>
            {!granting && repo.authorized && (
              <Badge variant="secondary" className="shrink-0">
                {t('已授权', 'Authorized')}
              </Badge>
            )}
          </div>
          <p
            className={
              'mt-1 line-clamp-2 min-h-8 text-xs leading-4 ' +
              (repo.description ? 'text-muted-foreground' : 'text-muted-foreground/70')
            }
          >
            {repo.description || t('暂无描述', 'No description')}
          </p>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {repo.language && (
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-primary/70" aria-hidden />
            {repo.language}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          <GitBranch className="size-3" aria-hidden />
          {repo.branch}
        </span>
        {repo.private && (
          <span className="inline-flex items-center gap-1">
            <Lock className="size-3" aria-hidden />
            {t('私有', 'Private')}
          </span>
        )}
        {!!repo.pushedAt && (
          <span
            className="inline-flex items-center gap-1"
            title={t('最近推送', 'Last pushed')}
          >
            <Clock className="size-3" aria-hidden />
            {new Date(repo.pushedAt).toLocaleDateString(i18n.language, {
              year: 'numeric',
              month: 'short',
              day: 'numeric',
            })}
          </span>
        )}
      </div>
    </button>
  )
}

export function GitHubRepoPicker({
  slug,
  spaceId,
  busy,
  onPick,
}: {
  slug: string
  spaceId: string
  busy: boolean
  onPick: (pick: GitHubPick) => void
}) {
  const { i18n } = useTranslation()
  const t = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const [tab, setTab] = useState('')
  const [search, setSearch] = useState('')
  const [granting, setGranting] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  const query = useQuery({
    queryKey: ['github-import-sources', spaceId],
    queryFn: () => spaceRequest<Sources>('grants', { slug, op: 'sources' }),
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
  })
  const data = query.data
  const entries: Entry[] = [
    ...(data?.tokens.map((token) => ({
      key: 'token:' + token.id,
      kind: 'token' as const,
      id: token.id,
      title: token.name,
      subtitle: '@' + token.login,
      repos: token.repos,
      error: token.error,
    })) ?? []),
    ...(data?.apps.map((app) => ({
      key: 'app:' + app.installationId,
      kind: 'app' as const,
      id: app.installationId,
      title: app.account || app.login,
      subtitle: 'GitHub App · #' + app.installationId,
      repos: app.repos,
    })) ?? []),
  ]
  const active = entries.find((entry) => entry.key === tab) ?? entries[0]
  const needle = search.trim().toLowerCase()
  const repos = active
    ? needle
      ? active.repos.filter((repo) =>
          [repo.repository, repo.description, repo.language].some((value) => value?.toLowerCase().includes(needle)),
        )
      : active.repos
    : []

  async function choose(entry: Entry, repo: Repo) {
    if (busy || granting) return
    setFailure('')
    setGranting(repo.repository)
    try {
      await spaceRequest('grants', {
        slug,
        op: 'authorize',
        repository: repo.repository,
        ...(entry.kind === 'token' ? { tokenId: entry.id } : { installationId: entry.id }),
      })
      onPick({
        repository: repo.repository,
        branch: repo.branch || 'main',
        ...(entry.kind === 'token' ? { tokenId: String(entry.id) } : { installationId: Number(entry.id) }),
        ...(repo.description ? { description: repo.description } : {}),
        ...(repo.language ? { language: repo.language } : {}),
        ...(repo.private !== undefined ? { private: repo.private } : {}),
      })
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      setFailure(
        code === 'conflict'
          ? t(
              '该仓库已通过其他令牌或 GitHub App 关联，请先在 GitHub 配置中解除原关联。',
              'This repository is linked through another token or GitHub App. Remove that link in GitHub configuration first.',
            )
          : code === 'forbidden'
            ? t(
                '无法访问该仓库，请检查令牌或 App 的仓库权限。',
                'This repository is not accessible. Check the token or App repository permissions.',
              )
            : code === 'not_found'
              ? t('此配置已不存在，请刷新后重试。', 'This configuration no longer exists. Refresh and try again.')
              : code === 'unavailable'
                ? t('GitHub 暂时不可用，请稍后重试。', 'GitHub is temporarily unavailable. Try again shortly.')
                : t('无法授权此仓库，请重试。', 'Could not authorize this repository. Try again.'),
      )
      if (code === 'forbidden' || code === 'not_found') void query.refetch()
    } finally {
      setGranting(null)
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {t(
            '选择一个仓库，下一步填写应用名称、分支和构建配置。',
            'Choose a repository, then set the app name, branch and build settings next.',
          )}
        </p>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={query.isFetching || !!granting}
          onClick={() => void query.refetch()}
        >
          <RefreshCw className={query.isFetching ? 'animate-spin' : undefined} />
          {t('刷新', 'Refresh')}
        </Button>
      </div>
      {query.isPending ? (
        <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
          <span className="sr-only" role="status">
            {t('正在读取 GitHub 配置…', 'Loading GitHub configuration…')}
          </span>
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="grid gap-2.5 rounded-xl border p-3.5">
              <div className="flex items-start gap-2.5">
                <Skeleton className="size-8 shrink-0" />
                <div className="grid flex-1 gap-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-full" />
                </div>
              </div>
              <Skeleton className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <div className="grid justify-items-center gap-3 rounded-xl border border-dashed p-8 text-center">
          <p role="alert" className="text-sm text-destructive">
            {t('无法读取 GitHub 配置，请稍后重试。', 'Could not load GitHub configuration. Try again shortly.')}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>
            {t('重试', 'Retry')}
          </Button>
        </div>
      ) : !active ? (
        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center">
          <FolderGit2 className="size-7 text-muted-foreground" aria-hidden />
          <p className="font-medium">{t('还没有可用的 GitHub 配置', 'No GitHub configuration yet')}</p>
          <p className="text-sm text-muted-foreground">
            {t(
              '先在 GitHub 配置中添加个人访问令牌或 GitHub App，再回来选择仓库。',
              'Add a personal access token or GitHub App in GitHub configuration, then come back to choose a repository.',
            )}
          </p>
          <Button asChild size="sm" variant="outline" className="mt-1">
            <Link to={'/w/' + spaceId + '/git'}>{t('前往 GitHub 配置', 'Open GitHub configuration')}</Link>
          </Button>
        </div>
      ) : (
        <>
          <Tabs
            value={active.key}
            onValueChange={(value) => {
              setTab(value)
              setSearch('')
              setFailure('')
            }}
            className="gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList className="max-w-full justify-start overflow-x-auto">
                {entries.map((entry) => (
                  <TabsTrigger key={entry.key} value={entry.key} className="flex-none">
                    {entry.kind === 'token' ? (
                      <KeyRound className="size-3.5" aria-hidden />
                    ) : (
                      <GithubMark className="size-3.5" />
                    )}
                    <span className="max-w-44 truncate">{entry.title}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
              {!active.error && !!active.repos.length && (
                <div className="relative w-full sm:w-56">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.preventDefault()
                    }}
                    placeholder={t('搜索仓库…', 'Search repositories…')}
                    aria-label={t('搜索仓库', 'Search repositories')}
                    className="h-8 pl-8 text-sm"
                  />
                </div>
              )}
            </div>
            {failure && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {failure}
              </p>
            )}
            {entries.map((entry) => {
              const list =
                entry.key === active.key
                  ? repos
                  : needle
                    ? entry.repos.filter((repo) =>
                        [repo.repository, repo.description, repo.language].some((value) =>
                          value?.toLowerCase().includes(needle),
                        ),
                      )
                    : entry.repos
              return (
                <TabsContent key={entry.key} value={entry.key} className="mt-1">
                  <p className="mb-2 text-xs text-muted-foreground">
                    {entry.subtitle}
                    {!entry.error && ` · ${entry.repos.length} ${t('个仓库', 'repositories')}`}
                  </p>
                  {entry.error === 'forbidden' ? (
                    <div className="grid justify-items-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center">
                      <p role="alert" className="text-sm text-destructive">
                        {t(
                          '此令牌已失效或无权访问仓库，请在 GitHub 配置中更换令牌。',
                          'This token has expired or cannot access repositories. Replace it in GitHub configuration.',
                        )}
                      </p>
                      <Button asChild size="sm" variant="outline">
                        <Link to={'/w/' + spaceId + '/git'}>{t('前往 GitHub 配置', 'Open GitHub configuration')}</Link>
                      </Button>
                    </div>
                  ) : entry.error === 'unavailable' ? (
                    <div className="grid justify-items-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center">
                      <p role="alert" className="text-sm text-destructive">
                        {t('暂时无法读取此配置的仓库，请稍后重试。', 'Could not read repositories for this configuration. Try again shortly.')}
                      </p>
                    </div>
                  ) : !entry.repos.length ? (
                    <p className="rounded-xl border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">
                      {t('此配置下没有可用的仓库。', 'No repositories are available under this configuration.')}
                    </p>
                  ) : !list.length ? (
                    <p className="rounded-xl border border-dashed px-6 py-8 text-center text-sm text-muted-foreground">
                      {t('没有匹配的仓库。', 'No repositories match your search.')}
                    </p>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                      {list.map((repo) => (
                        <RepoCard
                          key={repo.repository}
                          repo={repo}
                          busy={busy || !!granting}
                          granting={granting === repo.repository}
                          onSelect={() => void choose(entry, repo)}
                        />
                      ))}
                    </div>
                  )}
                </TabsContent>
              )
            })}
          </Tabs>
        </>
      )}
    </div>
  )
}
