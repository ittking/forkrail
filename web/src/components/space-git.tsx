import { SourceFields, type CheckedSource } from './space-source-fields'
import { intervalLabel } from './space-poll-interval'
import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { FolderGit2, GitBranch, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import { ConfirmDialog } from './staged'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

type Connection = {
  projectId: string
  repository: string
  branch: string
  directory: string
  updated: number
  revision: string
  source: 'connect' | 'import'
  phase?: 'active' | 'pending'
  tokenId?: string
  interval?: number
  lastSha?: string
  lastPreview: { branch: string; at: number; simulated: true } | null
}
type State = { preview: boolean; available: boolean; connections: Connection[] }
type Words = (zh: string, en: string) => string
type Call = <T>(op: string, data?: Record<string, unknown>) => Promise<T>
type Mode = 'connect' | 'import' | 'update' | 'push_preview' | 'disconnect'
type ActionDialog = { id: string; mode: Mode } | { id: string; mode: 'deploy'; revision: string }
function explain(error: unknown, t: Words, deploying = false) {
  const code = error instanceof Error ? error.message : ''
  return (
    {
      build_unavailable: t('本地预览未运行构建服务，无法部署。', 'The local preview has no build service and cannot deploy.'),
      deploy_failed: t(
        '提交构建失败，请查看部署记录并检查构建服务。',
        'Build submission failed. Check deployment history and the build service.',
      ),
      archive_too_large: t('代码包过大，请缩小构建目录。', 'The source archive is too large. Select a smaller directory.'),
      invalid_zip: t('无法读取代码包，请检查仓库内容。', 'Cannot read the source archive. Check the repository contents.'),
      forbidden: t('你没有执行此操作的权限。', 'You do not have permission for this action.'),
      not_found: t('应用或连接已不存在。', 'The app or connection no longer exists.'),
      invalid_request: t('请检查仓库名称、分支和相对目录。', 'Check the repository name, branch and relative directory.'),
      conflict: t('连接已更改。请刷新后重试。', 'The connection changed. Refresh and try again.'),
    }[code] ??
    (deploying
      ? t('无法确认部署结果，请先查看部署记录。', 'Could not confirm submission. Check deployment history first.')
      : t('Git 功能暂不可用。', 'Git is currently unavailable.'))
  )
}

export function SpaceGit({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  if (!view.current) return null
  return <GitPage key={JSON.stringify([view.user.id, view.current.id, view.current.role, project?.id])} view={view} project={project} />
}

function GitPage({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { i18n } = useTranslation()
  const t: Words = (zh, en) => (i18n.language?.startsWith('zh') ? zh : en)
  const [filter, setFilter] = useState('*')
  const [dialog, setDialog] = useState<ActionDialog>()
  const space = view.current!
  const client = useQueryClient()
  const scope = ['space-git', view.user.id, space.id, space.role] as const
  const id = project?.id ?? (filter === '*' ? undefined : filter)
  const projects = (project ? [project] : view.projects).filter((p) => !id || p.id === id)
  const call: Call = (op, data) => spaceRequest('git', { ...data, slug: space.slug, op })
  const list = useQuery({
    queryKey: [...scope, 'list', id],
    queryFn: () => call<State>('list', { id }),
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
  })
  const state = list.isFetchedAfterMount && !list.isError ? list.data : undefined
  const manage = space.role === 'owner' || space.role === 'admin'
  const canPreview = state?.preview && space.role !== 'viewer'
  const refresh = () => client.invalidateQueries({ queryKey: scope })
  const target = dialog && projects.find((p) => p.id === dialog.id)
  const connection = state?.connections.find((c) => c.projectId === target?.id)
  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{t('代码源', 'Code source')}</h2>
          <p className="text-sm text-muted-foreground">
            {project?.name ??
              t('查看和管理此工作空间的应用仓库连接。', 'View and manage repository connections for apps in this workspace.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!project && (
            <Select
              value={filter}
              onValueChange={(value) => {
                setFilter(value)
                setDialog(undefined)
              }}
            >
              <SelectTrigger aria-label={t('筛选应用', 'Filter by app')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="*">{t('全部应用', 'All apps')}</SelectItem>
                {view.projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" size="sm" aria-label={t('刷新代码源', 'Refresh code source')} onClick={() => void refresh()}>
            <RefreshCw />
          </Button>
        </div>
      </header>
      {view.buildsUnavailable && (
        <p className="rounded-lg border bg-muted/35 p-3 text-sm">
          {t(
            '本地预览未运行 Linux 构建服务，手动和自动部署均已暂停。可通过「编辑连接」检查分支和构建目录。',
            'Local preview has no Linux builder. Manual and automatic deployments are paused. Use Edit connection to check the branch and build directory.',
          )}
        </p>
      )}
      {state?.preview && (
        <p className="rounded-lg border bg-muted/35 p-3 text-sm">
          <Badge variant="secondary" className="me-2">
            {t('本地预览', 'Local preview')}
          </Badge>
          {t(
            '连接、导入和推送预览均为模拟，不会访问 GitHub、构建或部署。',
            'Connections, imports and push previews are simulated. They never contact GitHub, build or deploy.',
          )}
        </p>
      )}
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {explain(list.error, t)}
        </p>
      ) : !state ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('正在加载…', 'Loading…')}
        </p>
      ) : !state.available ? (
        <div className="space-y-2 rounded-lg border p-4 text-sm text-muted-foreground">
          <p>{t('当前空间尚未配置可用的 GitHub 代码源。', 'No GitHub source is configured in this workspace yet.')}</p>
          {manage && (
            <Link className="text-primary underline" to={'/w/' + space.id + '/git'}>
              {t('前往 GitHub 配置', 'Open GitHub configuration')}
            </Link>
          )}
        </div>
      ) : !projects.length ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
          {t('此工作空间没有可供选择的已有应用。', 'There are no existing apps to select in this workspace.')}
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {projects.map((p) => {
            const c = state.connections.find((row) => row.projectId === p.id)
            return (
              <li key={p.id} className="flex flex-wrap justify-between gap-3 p-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <FolderGit2 aria-hidden className="size-4" />
                    <p className="font-medium">{p.name}</p>
                    <Badge variant="secondary">
                      {c
                        ? c.source === 'import'
                          ? state.preview
                            ? t('已模拟导入', 'Simulated import')
                            : t('已导入', 'Imported')
                          : c.phase === 'pending'
                            ? t('等待核对', 'Awaiting reconciliation')
                            : state.preview
                              ? t('已模拟连接', 'Simulated connection')
                              : t('已连接', 'Connected')
                        : t('未连接', 'Disconnected')}
                    </Badge>
                  </div>
                  {c && (
                    <div className="space-y-1 break-all text-sm text-muted-foreground">
                      <p className="font-mono">{c.repository}</p>
                      <p>
                        {t('分支', 'Branch')} <code>{c.branch}</code> · {t('目录', 'Directory')} <code>{c.directory || '/'}</code>
                      </p>
                      {!state.preview && c.tokenId && (
                        <p>
                          {t('自动部署检查', 'Automatic deployment polling')} · {intervalLabel(c.interval ?? 0, t)}
                          {c.lastSha && (
                            <>
                              {' · '}
                              {t('最近记录的提交', 'Last recorded commit')} <code title={c.lastSha}>{c.lastSha.slice(0, 12)}</code>
                            </>
                          )}
                        </p>
                      )}
                      {c.lastPreview && (
                        <p>
                          <GitBranch aria-hidden className="me-1 inline size-3" />
                          {t('最近一次模拟推送', 'Latest simulated push')} · <code>{c.lastPreview.branch}</code> ·{' '}
                          {new Date(c.lastPreview.at).toLocaleString(i18n.language)}
                        </p>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {c && canPreview && (
                    <Button size="sm" variant="outline" onClick={() => setDialog({ id: p.id, mode: 'push_preview' })}>
                      {t('推送预览', 'Preview push')}
                    </Button>
                  )}
                  {manage &&
                    c?.phase !== 'pending' &&
                    (c ? (
                      <>
                        {!view.buildsUnavailable && !state.preview && c.tokenId && (
                          <Button size="sm" onClick={() => setDialog({ id: p.id, mode: 'deploy', revision: c.revision })}>
                            {t('部署到生产环境', 'Deploy to production')}
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => setDialog({ id: p.id, mode: 'update' })}>
                          {!state.preview && c.tokenId ? t('编辑连接', 'Edit connection') : t('分支与目录', 'Branch and directory')}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setDialog({ id: p.id, mode: 'disconnect' })}>
                          {t('断开连接', 'Disconnect')}
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setDialog({ id: p.id, mode: 'connect' })}>
                          {t('连接仓库', 'Connect repository')}
                        </Button>
                        {state.preview && (
                          <Button size="sm" variant="outline" onClick={() => setDialog({ id: p.id, mode: 'import' })}>
                            {t('导入到此应用', 'Import into this app')}
                          </Button>
                        )}
                      </>
                    ))}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {!view.buildsUnavailable &&
        dialog?.mode === 'deploy' &&
        target &&
        state?.available &&
        !state.preview &&
        manage &&
        connection?.tokenId &&
        connection.phase !== 'pending' && (
          <DeployConfirm
            key={dialog.id + ':' + dialog.revision}
            project={target}
            connection={connection}
            revision={dialog.revision}
            call={call}
            close={() => setDialog(undefined)}
            refresh={refresh}
            t={t}
          />
        )}
      {dialog && dialog.mode !== 'deploy' && target && state?.available && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDialog(undefined)
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <GitForm
              key={`${target.id}:${dialog.mode}:${connection?.revision}`}
              close={() => setDialog(undefined)}
              refresh={refresh}
              workspace={space}
              project={target}
              connection={connection}
              call={call}
              mode={dialog.mode}
              preview={state.preview}
              t={t}
            />
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}

function DeployConfirm({
  project,
  connection,
  revision,
  call,
  close,
  refresh,
  t,
}: {
  project: SpaceProject
  connection: Connection
  revision: string
  call: Call
  close: () => void
  refresh: () => Promise<void>
  t: Words
}) {
  const [error, setError] = useState<Error>()
  const changed = revision !== connection.revision
  return (
    <ConfirmDialog
      title={t('部署到生产环境？', 'Deploy to production?')}
      description={t(
        `将 ${connection.repository} 的 ${connection.branch} 分支部署到 ${project.name} 的生产环境。`,
        `Deploy the ${connection.branch} branch of ${connection.repository} to production for ${project.name}.`,
      )}
      label={t('部署到生产环境', 'Deploy to production')}
      busy={t('正在提交…', 'Submitting…')}
      disabled={changed}
      onClose={close}
      onConfirm={async () => {
        if (changed) return false
        setError(undefined)
        try {
          const result = await call<{ id: string }>('deploy', { id: project.id, revision })
          toast.success(t('已提交生产部署', 'Production deployment submitted'), { description: result.id })
          void refresh()
          return true
        } catch (e) {
          setError(e instanceof Error ? e : new Error('unavailable'))
          return false
        }
      }}
    >
      {(changed || error) && (
        <p role="alert" className="text-sm text-destructive">
          {explain(changed ? new Error('conflict') : error, t, true)}
        </p>
      )}
    </ConfirmDialog>
  )
}

function GitForm({
  workspace,
  project,
  connection,
  mode,
  preview,
  call,
  t,
  refresh,
  close,
}: {
  workspace: NonNullable<SpaceView['current']>
  project: SpaceProject
  connection?: Connection
  mode: Mode
  preview: boolean
  call: Call
  t: Words
  refresh: () => Promise<void>
  close: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const add = mode === 'connect' || mode === 'import'
  const [scan, setScan] = useState<CheckedSource | null>(null)
  const inspect = !preview && (add || mode === 'update')
  const pat = !!connection?.tokenId
  const titles: Record<Mode, string> = {
    connect: preview ? t('模拟连接仓库', 'Simulate repository connection') : t('连接授权仓库', 'Connect authorized repository'),
    import: preview
      ? t('模拟导入到已有应用', 'Simulate import into an existing app')
      : t('绑定授权仓库到已有应用', 'Link authorized repository to existing app'),
    update: pat ? t('编辑代码源', 'Edit code source') : t('修改分支和目录', 'Edit branch and directory'),
    push_preview: t('模拟推送预览', 'Simulate a push preview'),
    disconnect: preview ? t('断开模拟连接', 'Disconnect simulated repository') : t('断开仓库连接', 'Disconnect repository'),
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    if (inspect && !scan) return
    setBusy(true)
    setError(undefined)
    try {
      await call(mode, {
        id: project.id,
        revision: connection?.revision,
        ...Object.fromEntries(fields),
        ...(inspect ? scan : {}),
      })
      close()
      await refresh()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{titles[mode]}</DialogTitle>
        <DialogDescription>
          {project.name} ·{' '}
          {preview
            ? mode === 'import'
              ? t('仓库留空将使用样例名称，不会新建应用。', 'Leave the repository blank to use a sample name. This does not create an app.')
              : t('此操作只修改本地预览记录。', 'This action changes only the local preview record.')
            : t(
                '仅允许连接已授权给此工作区的仓库。连接不会立即启动构建。',
                'Only repositories granted to this workspace can be linked. Connecting does not start a build.',
              )}
        </DialogDescription>
      </DialogHeader>
      <form method="post" className="grid gap-3" onSubmit={submit}>
        {inspect && <SourceFields workspace={workspace} fixed={connection} busy={busy} onChange={setScan} />}
        {add && preview && (
          <label className="grid gap-1 text-sm">
            {t('仓库', 'Repository')}
            <Input name="repository" placeholder="owner/repository" maxLength={180} required={!preview || mode === 'connect'} />
          </label>
        )}
        {preview && mode !== 'disconnect' && (
          <label className="grid gap-1 text-sm">
            {preview ? t('分支', 'Branch') : t('生产分支', 'Production branch')}
            <Input name="branch" defaultValue={connection?.branch ?? 'main'} maxLength={255} required />
          </label>
        )}
        {preview && (add || mode === 'update') && (
          <label className="grid gap-1 text-sm">
            {t('相对仓库根目录', 'Path relative to the repository root')}
            <Input name="directory" placeholder="apps/web" defaultValue={connection?.directory ?? ''} maxLength={240} />
            <span className="text-xs text-muted-foreground">{t('留空使用仓库根目录。', 'Leave blank to use the repository root.')}</span>
          </label>
        )}

        {!!error && (
          <p role="alert" className="text-sm text-destructive">
            {explain(error, t)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>
            {t('取消', 'Cancel')}
          </Button>
          <Button variant={mode === 'disconnect' ? 'destructive' : 'default'} disabled={busy || (inspect && !scan)}>
            {titles[mode]}
          </Button>
        </div>
      </form>
    </>
  )
}
