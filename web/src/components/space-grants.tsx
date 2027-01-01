import { SourceFields, type CheckedSource } from './space-source-fields'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { Plus, ExternalLink, FolderGit2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import { useQuery } from '#/lib/react-query'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog'
import { Tabs, TabsList, TabsTrigger, TabsContent } from './ui/tabs'
import { repoLimit, SpaceGrantTokenForm, grantError, repoKey, type TokenConnection } from './space-grant-token-form'
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './ui/select'
import { GithubMark } from './logos'

type Repo = { repository: string; installationId: number; branch?: string }
type Grant = Repo & { revision: string; enabled: boolean; tokenId?: string }
type Binding = {
  projectId: string
  repository?: string
  grantRevision: string
  branch: string
  directory: string
  revision: string
  phase: string
}
type State = {
  ready: boolean
  enabled: boolean
  configured: boolean
  capable: boolean
  app?: string
  installUrl?: string | null
  available: (Repo & { repositoryId: number })[]
  grants: Grant[]
  connections: Binding[]
  tokens?: TokenConnection[]
}

export function SpaceGrants({ view }: { view: SpaceView }) {
  const { i18n } = useTranslation()
  const t = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const { slug, id } = view.current!
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [tokenBusy, setTokenBusy] = useState(false)
  const [method, setMethod] = useState('token')
  const [adding, setAdding] = useState<TokenConnection>()
  const [rotation, setRotation] = useState<TokenConnection>()
  const [removing, setRemoving] = useState<TokenConnection>()
  const [binding, setBinding] = useState<{ grant: Grant; link?: Binding }>()
  const [scan, setScan] = useState<CheckedSource | null>(null)
  const [target, setTarget] = useState('')
  const [filter, setFilter] = useState('')
  const query = useQuery({
    queryKey: ['github-connections', view.user.id, id, view.current!.role],
    queryFn: () => spaceRequest<State>('grants', { slug, op: 'connections' }),
    gcTime: 0,
    retry: false,
  })
  const data = query.data
  const tokens = data?.tokens ?? []
  function openAdd() {
    setRotation(undefined)
    setMethod('token')
    setOpen(true)
  }
  useEffect(() => {
    const result = new URLSearchParams(location.search).get('github')
    if (result === 'choose') {
      setMethod('app')
      setOpen(true)
    }
    if (result === 'error') toast.error(t('GitHub 验证失败，请重新授权。', 'GitHub verification failed. Try again.'))
  }, [])
  async function send(op: string, fields: object = {}, git = false) {
    setBusy(true)
    try {
      const result = await spaceRequest<{ url?: string }>(git ? 'git' : 'grants', { slug, op, ...fields })
      if (op === 'start' && result.url) {
        location.assign(result.url)
        return
      }
      setBinding(undefined)
      await query.refetch()
      toast.success(t('连接已更新', 'Connections updated'))
      return true
    } catch (error) {
      toast.error(grantError(error, t, op))
      return false
    } finally {
      setBusy(false)
    }
  }
  if (query.isError)
    return (
      <Button variant="outline" onClick={() => void query.refetch()}>
        {t('无法读取 GitHub 连接，重试', 'Could not load GitHub connections. Retry')}
      </Button>
    )
  if (!data) return <Loader2 className="animate-spin" />
  const free = view.projects.filter((p) => !data.connections.some((c) => c.projectId === p.id))
  const groups = new Map<number, Grant[]>()
  for (const g of data.grants) {
    if (g.installationId === 0 || g.tokenId) continue
    const rows = groups.get(g.installationId) ?? []
    rows.push(g)
    groups.set(g.installationId, rows)
  }
  const available = data.available.filter(
    (r) =>
      r.repository.toLowerCase().includes(filter.trim().toLowerCase()) &&
      !data.grants.some((g) => g.repository.toLowerCase() === r.repository.toLowerCase()),
  )
  const hint = !data.configured
    ? t('请联系实例管理员完成 GitHub App 配置。', 'Ask the instance administrator to finish GitHub App setup.')
    : !data.enabled
      ? t('此实例尚未启用 GitHub App 连接。', 'GitHub App connections are disabled on this instance.')
      : !data.capable
        ? t('控制服务暂时无法绑定应用。', 'App linking is unavailable on this controller.')
        : t('GitHub App 暂不可用。', 'GitHub App is currently unavailable.')
  const existing = new Set(data.grants.map((grant) => repoKey(grant.repository)))
  const tokenGrants = (token: TokenConnection) => data.grants.filter((grant) => grant.tokenId === token.id)
  const tokenLinks = (token: TokenConnection) => {
    const revisions = new Set(tokenGrants(token).map((grant) => grant.revision))
    const repositories = new Set(token.repositories.map(repoKey))
    return new Set(
      data.connections
        .filter(
          (link) => revisions.has(link.grantRevision) || (link.repository !== undefined && repositories.has(repoKey(link.repository))),
        )
        .map((link) => link.projectId),
    ).size
  }
  const renderGrant = (g: Grant) => (
    <div className="space-y-3 p-4 text-sm" key={g.revision}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto break-all font-medium">{g.repository}</span>
        {g.enabled && (g.tokenId || data.capable) && free.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setTarget(free[0].id)
              setBinding({ grant: g })
            }}
          >
            {t('关联应用', 'Link app')}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || (g.installationId !== 0 && !data.enabled)}
          onClick={() => void send(g.enabled ? 'disable' : 'enable', { revision: g.revision, repository: g.repository })}
        >
          {g.enabled ? t('停用', 'Disable') : t('重新启用', 'Enable')}
        </Button>
      </div>
      {data.connections
        .filter((c) => c.grantRevision === g.revision)
        .map((c) => (
          <div key={c.projectId} className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/50 px-3 py-2">
            <Link className="font-medium hover:underline" to={'/w/' + id + '/projects/' + c.projectId + '/git'}>
              {view.projects.find((p) => p.id === c.projectId)?.name}
            </Link>
            <code className="mr-auto text-xs">
              {c.branch} · {c.directory || '/'}
            </code>
            {c.phase === 'pending' && t('处理中', 'Pending')}
            {g.enabled && (g.tokenId || data.capable) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setTarget(c.projectId)
                  setBinding({ grant: g, link: c })
                }}
              >
                {t('解除关联', 'Unlink')}
              </Button>
            )}
          </div>
        ))}
    </div>
  )

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <GithubMark className="size-5" />
            {t('GitHub 连接', 'GitHub connections')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              '可使用个人访问令牌或 GitHub App 授权仓库，再关联工作空间应用。',
              'Authorize repositories with a personal access token or GitHub App, then link workspace apps.',
            )}
          </p>
        </div>
        <Button onClick={openAdd}>
          <Plus />
          {t('添加连接', 'Add connection')}
        </Button>
      </header>
      <p className="text-sm text-muted-foreground">
        {t(
          tokens.length + ' 个令牌连接 · ' + groups.size + ' 个 App 安装 · ' + data.connections.length + ' 个关联应用',
          tokens.length + ' token connections · ' + groups.size + ' App installations · ' + data.connections.length + ' linked apps',
        )}
      </p>
      {!groups.size && !tokens.length && (
        <div className="rounded-xl bg-card px-5 py-10 text-center shadow-card">
          <FolderGit2 className="mx-auto mb-3 size-7 text-muted-foreground" />
          <p className="font-medium">{t('尚未连接 GitHub', 'No GitHub connections')}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('添加连接后，选择要授权给此工作空间的仓库。', 'Add a connection to select repositories for this workspace.')}
          </p>
        </div>
      )}
      {tokens.map((token) => {
        const links = tokenLinks(token)
        return (
          <article key={token.id} className="divide-y rounded-xl bg-card shadow-card">
            <header className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <strong className="break-words">{token.name}</strong>
                <p className="text-sm text-muted-foreground">
                  {t('个人访问令牌', 'Personal access token')} · @{token.login} · {token.repositories.length} {t('个仓库', 'repositories')}{' '}
                  · {links} {t('个关联应用', 'linked apps')}
                </p>
                {Number.isFinite(token.updated) && token.updated > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t('更新于', 'Updated')}{' '}
                    <time dateTime={new Date(token.updated).toISOString()}>
                      {new Date(token.updated).toLocaleDateString(i18n.language)}
                    </time>
                  </p>
                )}
                {links > 0 && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {t('解除所有应用关联后才能移除此令牌。', 'Unlink all apps before removing this token.')}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {token.canAdd && (
                  <Button size="sm" disabled={busy || token.repositories.length >= repoLimit} onClick={() => setAdding(token)}>
                    <Plus />
                    {token.repositories.length >= repoLimit ? t('仓库已满', 'Repository limit reached') : t('添加仓库', 'Add repositories')}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setRotation(token)
                    setMethod('token')
                    setOpen(true)
                  }}
                >
                  {t('更换令牌', 'Replace token')}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy || links > 0} onClick={() => setRemoving(token)}>
                  {t('移除', 'Remove')}
                </Button>
              </div>
            </header>
            {tokenGrants(token).map(renderGrant)}
          </article>
        )
      })}
      {[...groups].map(([installation, rows]) => (
        <article key={installation} className="divide-y rounded-xl bg-card shadow-card">
          <header className="flex items-center gap-2 p-4">
            <GithubMark className="size-5" />
            <strong>{rows[0].repository.split('/')[0]}</strong>
            <span className="text-sm text-muted-foreground">
              #{installation} · {rows.length} {t('个仓库', 'repositories')}
            </span>
          </header>
          {rows.map(renderGrant)}
        </article>
      ))}
      <Dialog
        open={!!adding}
        onOpenChange={(v) => {
          if (!v && !tokenBusy) setAdding(undefined)
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!tokenBusy}>
          <DialogHeader>
            <DialogTitle>{t('添加仓库', 'Add repositories')}</DialogTitle>
            <DialogDescription>
              {adding?.name} · @{adding?.login}
            </DialogDescription>
          </DialogHeader>
          {adding && (
            <SpaceGrantTokenForm
              key={adding.id}
              slug={slug}
              adding={adding}
              existing={existing}
              t={t}
              onBusyChange={setTokenBusy}
              onSaved={() => {
                setAdding(undefined)
                void query.refetch()
                toast.success(t('已添加仓库', 'Repositories added'))
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!value && tokenBusy) return
          setOpen(value)
          if (!value) setRotation(undefined)
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!tokenBusy}>
          <DialogHeader>
            <DialogTitle>
              {rotation ? t('更换 GitHub 令牌', 'Replace GitHub token') : t('添加 GitHub 连接', 'Add GitHub connection')}
            </DialogTitle>
            <DialogDescription>
              {rotation
                ? rotation.name
                : t(
                    '选择一种连接方式，并为此工作空间授权仓库。',
                    'Choose a connection method and authorize repositories for this workspace.',
                  )}
            </DialogDescription>
          </DialogHeader>
          {open && (
            <Tabs
              value={method}
              onValueChange={(value) => {
                if (!tokenBusy) setMethod(value)
              }}
            >
              {!rotation && (
                <TabsList>
                  <TabsTrigger value="token">{t('个人访问令牌', 'Personal access token')}</TabsTrigger>
                  <TabsTrigger value="app" disabled={tokenBusy}>
                    GitHub App
                  </TabsTrigger>
                </TabsList>
              )}
              <TabsContent value="token" className="mt-3">
                {method === 'token' && (
                  <SpaceGrantTokenForm
                    key={rotation?.id ?? 'new'}
                    slug={slug}
                    rotation={rotation}
                    existing={existing}
                    t={t}
                    onBusyChange={setTokenBusy}
                    onSaved={() => {
                      setOpen(false)
                      setRotation(undefined)
                      void query.refetch()
                      toast.success(t('令牌连接已保存', 'Token connection saved'))
                    }}
                  />
                )}
              </TabsContent>
              <TabsContent value="app" className="mt-3 space-y-3">
                {data.ready && (
                  <p className="text-sm text-muted-foreground">
                    {t(
                      '在 GitHub 上安装应用，再验证账号并选择你有管理权限的仓库。',
                      'Install the app on GitHub, then verify your account and choose repositories you administer.',
                    )}
                  </p>
                )}
                {data.ready ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {data.installUrl && (
                        <Button asChild variant="outline">
                          <a href={data.installUrl} target="_blank" rel="noreferrer">
                            {t('安装 GitHub App', 'Install GitHub App')}
                            <ExternalLink />
                          </a>
                        </Button>
                      )}
                      <Button disabled={busy} onClick={() => void send('start')}>
                        {t('验证 GitHub 账号', 'Verify GitHub account')}
                      </Button>
                    </div>
                    {data.available.length > 0 && (
                      <Input
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                        placeholder={t('搜索账号或仓库', 'Search accounts or repositories')}
                      />
                    )}
                    <div className="max-h-72 divide-y overflow-auto">
                      {available.map((r) => (
                        <div className="flex items-center justify-between gap-2 py-2 text-sm" key={r.repositoryId}>
                          <span className="break-all">{r.repository}</span>
                          <Button size="sm" disabled={busy} onClick={() => void send('select', { repositoryId: r.repositoryId })}>
                            {t('授权', 'Authorize')}
                          </Button>
                        </div>
                      ))}
                      {!available.length && (
                        <p className="text-sm text-muted-foreground">
                          {t(
                            '暂无可添加的仓库。请检查应用安装范围并重新验证。',
                            'No repositories to add. Check installation access and verify again.',
                          )}
                        </p>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">{hint}</p>
                )}
              </TabsContent>
            </Tabs>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!removing}
        onOpenChange={(value) => {
          if (!value && !busy) setRemoving(undefined)
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          {removing && (
            <>
              <DialogHeader>
                <DialogTitle>{t('移除令牌连接', 'Remove token connection')}</DialogTitle>
                <DialogDescription>
                  {t('此操作会撤销该连接在此工作空间的仓库授权。', 'This removes the connection’s repository grants from this workspace.')}
                </DialogDescription>
              </DialogHeader>
              <p className="break-words text-sm font-medium">{removing.name}</p>
              <Button
                variant="destructive"
                disabled={busy || tokenLinks(removing) > 0}
                onClick={async () => {
                  if (await send('tokenRemove', { id: removing.id })) setRemoving(undefined)
                }}
              >
                {t('确认移除', 'Confirm removal')}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!binding}
        onOpenChange={(v) => {
          if (!v && !busy) setBinding(undefined)
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          {binding && (
            <>
              <DialogHeader>
                <DialogTitle>{binding.link ? t('解除应用关联', 'Unlink app') : t('关联应用', 'Link app')}</DialogTitle>
                <DialogDescription>{binding.grant.repository}</DialogDescription>
              </DialogHeader>
              {binding.link ? (
                <>
                  <p>{view.projects.find((p) => p.id === target)?.name}</p>
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void send('disconnect', { id: target, revision: binding.link?.revision }, true)}
                  >
                    {t('确认解除关联', 'Confirm unlink')}
                  </Button>
                </>
              ) : (
                <form
                  className="grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (scan) void send('connect', { id: target, ...Object.fromEntries(new FormData(e.currentTarget)), ...scan }, true)
                  }}
                >
                  <Select value={target} onValueChange={setTarget}>
                    <SelectTrigger aria-label={t('应用', 'App')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {free.map((p) => (
                        <SelectItem value={p.id} key={p.id}>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <SourceFields workspace={view.current!} fixed={binding.grant} busy={busy} onChange={setScan} />
                  <Button disabled={busy || !target || !scan}>{t('关联应用', 'Link app')}</Button>
                </form>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
