import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, FolderGit2, Loader2, Plus, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import { useQuery } from '#/lib/react-query'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'
import { SpaceGrantTokenForm, grantError, type TokenConnection } from './space-grant-token-form'
import { GithubMark } from './logos'

type Grant = {
  repository: string
  repositoryId: number
  installationId: number
  enabled: boolean
  revision: string
  branch?: string
  tokenId?: string
}
type Binding = {
  projectId: string
  repository?: string
  grantRevision: string
  branch: string
  directory: string
  revision: string
  phase: string
}
type AppConnection = {
  id: number
  installationId: number
  account: string
  login: string
  updated: number
  repositoryCount: number
}
type State = {
  ready: boolean
  enabled: boolean
  configured: boolean
  capable: boolean
  app?: string
  installUrl?: string | null
  tokens: TokenConnection[]
  apps: AppConnection[]
  grants: Grant[]
  connections: Binding[]
}

export function SpaceGrants({ view }: { view: SpaceView }) {
  const { i18n } = useTranslation()
  const t = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const { slug, id } = view.current!
  const [open, setOpen] = useState(false)
  const [tokenBusy, setTokenBusy] = useState(false)
  const [method, setMethod] = useState('token')
  const [rotation, setRotation] = useState<TokenConnection>()
  const [removing, setRemoving] = useState<TokenConnection>()
  const [removingApp, setRemovingApp] = useState<AppConnection>()
  const [busy, setBusy] = useState(false)
  const query = useQuery({
    queryKey: ['github-connections', view.user.id, id, view.current!.role],
    queryFn: () => spaceRequest<State>('grants', { slug, op: 'connections' }),
    gcTime: 0,
    retry: false,
  })
  const data = query.data
  const queryRefetch = query.refetch
  function openAdd(startMethod: 'token' | 'app' = 'token') {
    setRotation(undefined)
    setMethod(startMethod)
    setOpen(true)
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const result = params.get('github')
    if (!result) return
    if (result === 'connected') toast.success(t('GitHub App 已连接', 'GitHub App connected'))
    else if (result === 'error') toast.error(t('GitHub 验证失败，请重新授权。', 'GitHub verification failed. Try again.'))
    params.delete('github')
    const query = params.toString()
    window.history.replaceState(window.history.state, '', location.pathname + (query ? '?' + query : '') + location.hash)
    if (result === 'connected') void queryRefetch()
    // The callback result is consumed once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function send(op: string, fields: object = {}) {
    setBusy(true)
    try {
      const result = await spaceRequest<{ url?: string }>('grants', { slug, op, ...fields })
      if (op === 'start' && result.url) {
        location.assign(result.url)
        return
      }
      await query.refetch()
      toast.success(t('配置已更新', 'Configuration updated'))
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
        {t('无法读取 GitHub 配置，重试', 'Could not load GitHub configuration. Retry')}
      </Button>
    )
  if (!data) return <Loader2 className="animate-spin" />
  const linkedProjects = (grants: Grant[]) => {
    const revisions = new Set(grants.map((grant) => grant.revision))
    return new Set(data.connections.filter((link) => revisions.has(link.grantRevision)).map((link) => link.projectId)).size
  }
  const tokenLinks = (token: TokenConnection) =>
    linkedProjects(data.grants.filter((grant) => grant.tokenId === token.id))
  const appLinks = (app: AppConnection) =>
    linkedProjects(data.grants.filter((grant) => !grant.tokenId && grant.installationId === app.installationId))
  const hint = !data.configured
    ? t('请联系实例管理员完成 GitHub App 配置。', 'Ask the instance administrator to finish GitHub App setup.')
    : !data.enabled
      ? t('此实例尚未启用 GitHub App。', 'GitHub App connections are disabled on this instance.')
      : !data.capable
        ? t('控制服务暂时无法绑定应用。', 'App linking is unavailable on this controller.')
        : ''
  const empty = !data.tokens.length && !data.apps.length

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <GithubMark className="size-5" />
            {t('GitHub 配置', 'GitHub configuration')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              '配置个人访问令牌和 GitHub App 授权。仓库在新建或连接应用时选择。',
              'Configure personal access tokens and GitHub App authorizations. Repositories are selected when creating or connecting an app.',
            )}
          </p>
        </div>
        <Button onClick={() => openAdd('token')}>
          <Plus />
          {t('添加配置', 'Add configuration')}
        </Button>
      </header>

      {empty && (
        <div className="rounded-xl bg-card px-5 py-10 text-center shadow-card">
          <FolderGit2 className="mx-auto mb-3 size-7 text-muted-foreground" />
          <p className="font-medium">{t('尚未配置 GitHub', 'GitHub is not configured')}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('添加令牌或 GitHub App 后，即可在新建应用时选择仓库。', 'Add a token or GitHub App to choose repositories when creating an app.')}
          </p>
        </div>
      )}

      {!!data.tokens.length && (
        <section className="space-y-3">
          <h3 className="text-xs font-semibold text-muted-foreground">{t('个人访问令牌', 'Personal access tokens')}</h3>
          {data.tokens.map((token) => {
            const links = tokenLinks(token)
            return (
              <article key={token.id} className="rounded-xl bg-card p-4 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <strong className="break-words">{token.name}</strong>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {t('个人访问令牌', 'Personal access token')} · @{token.login} · {links} {t('个关联应用', 'linked apps')}
                    </p>
                    {Number.isFinite(token.updated) && token.updated > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t('更新于', 'Updated')}{' '}
                        <time dateTime={new Date(token.updated).toISOString()}>
                          {new Date(token.updated).toLocaleDateString(i18n.language)}
                        </time>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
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
                </div>
                {links > 0 && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t('解除应用关联后才能移除此令牌。', 'Disconnect linked apps before removing this token.')}
                  </p>
                )}
              </article>
            )
          })}
        </section>
      )}

      {!!data.apps.length && (
        <section className="space-y-3">
          <h3 className="text-xs font-semibold text-muted-foreground">GitHub App</h3>
          {data.apps.map((app) => {
            const links = appLinks(app)
            return (
              <article key={app.installationId} className="rounded-xl bg-card p-4 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-semibold">
                      <GithubMark className="size-5" />
                      {app.account || app.login}
                    </p>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      #{app.installationId} · {app.repositoryCount} {t('个可用仓库', 'repositories')} · {links}{' '}
                      {t('个关联应用', 'linked apps')}
                    </p>
                    {Number.isFinite(app.updated) && app.updated > 0 && (
                      <p className="text-xs text-muted-foreground">
                        {t('更新于', 'Updated')}{' '}
                        <time dateTime={new Date(app.updated).toISOString()}>
                          {new Date(app.updated).toLocaleDateString(i18n.language)}
                        </time>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={busy || !data.ready} onClick={() => openAdd('app')}>
                      <RefreshCw />
                      {t('重新验证', 'Verify again')}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy || links > 0} onClick={() => setRemovingApp(app)}>
                      {t('移除', 'Remove')}
                    </Button>
                  </div>
                </div>
                {links > 0 && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    {t('解除应用关联后才能移除此 App 配置。', 'Disconnect linked apps before removing this App configuration.')}
                  </p>
                )}
              </article>
            )
          })}
        </section>
      )}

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
              {rotation ? t('更换 GitHub 令牌', 'Replace GitHub token') : t('添加 GitHub 配置', 'Add GitHub configuration')}
            </DialogTitle>
            <DialogDescription>
              {rotation
                ? rotation.name
                : t(
                    '选择个人访问令牌或 GitHub App；这里不选择具体应用仓库。',
                    'Choose a personal access token or GitHub App. Repositories are not selected here.',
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
                    t={t}
                    onBusyChange={setTokenBusy}
                    onSaved={() => {
                      setOpen(false)
                      setRotation(undefined)
                      void query.refetch()
                      toast.success(t('令牌配置已保存', 'Token configuration saved'))
                    }}
                  />
                )}
              </TabsContent>
              <TabsContent value="app" className="mt-3 space-y-3">
                {data.ready ? (
                  <>
                    <p className="text-sm text-muted-foreground">
                      {t(
                        '在 GitHub 上安装或更新 App 授权，然后验证账号。验证结果只保存可用仓库的元数据，不保存 GitHub 令牌。',
                        'Install or update the App on GitHub, then verify your account. Only repository metadata is saved; no GitHub token is stored.',
                      )}
                    </p>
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
        <DialogContent>
          {removing && (
            <>
              <DialogHeader>
                <DialogTitle>{t('移除令牌配置', 'Remove token configuration')}</DialogTitle>
                <DialogDescription>
                  {t('此操作会删除令牌，并移除尚未关联应用的仓库授权。', 'This removes the token and repository authorizations that are not linked to apps.')}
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
        open={!!removingApp}
        onOpenChange={(value) => {
          if (!value && !busy) setRemovingApp(undefined)
        }}
      >
        <DialogContent>
          {removingApp && (
            <>
              <DialogHeader>
                <DialogTitle>{t('移除 GitHub App 配置', 'Remove GitHub App configuration')}</DialogTitle>
                <DialogDescription>
                  {t(
                    '移除后，需要重新验证才能再次从该 App 选择仓库。已有应用关联不受影响。',
                    'After removal, verify again before choosing repositories from this App. Existing app links are kept.',
                  )}
                </DialogDescription>
              </DialogHeader>
              <p className="break-words text-sm font-medium">{removingApp.account || removingApp.login}</p>
              <Button
                variant="destructive"
                disabled={busy || appLinks(removingApp) > 0}
                onClick={async () => {
                  if (await send('appRemove', { installationId: removingApp.installationId })) setRemovingApp(undefined)
                }}
              >
                {t('确认移除', 'Confirm removal')}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
