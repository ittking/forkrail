import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'

type Release = { id: string; projectId: string; projectName: string; state: string; created: number; url?: string }
type Action = 'cancel' | 'redeploy' | 'promote' | 'rollback'
type Detail = {
  id: string
  state: string
  created: number
  target: string
  current: boolean
  sample: boolean
  actions: Action[]
  logs: boolean
  readyAt?: number
  runtime?: string
}
type Line = { seq: number; text: string }
type Log = { lines: Line[]; more: boolean; complete: boolean; sample: boolean }

type Props = { view: SpaceView; project?: SpaceProject }

export function SpaceReleases(props: Props) {
  if (!props.project) return null
  return <ReleasesContent key={`${props.view.current?.id}/${props.project.id}`} view={props.view} project={props.project} />
}

function ReleasesContent({ view, project }: { view: SpaceView; project: SpaceProject }) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const t = (cn: string, en: string) => (zh ? cn : en)
  const slug = view.current?.slug
  const [revision, refresh] = useState(0)
  const [list, setList] = useState<{ items: Release[]; sample: boolean }>()
  const [selected, select] = useState<Release>()
  const [detail, setDetail] = useState<Detail>()
  const [log, setLog] = useState<Log>()
  const [logError, setLogError] = useState(false)
  const [logBusy, setLogBusy] = useState(false)
  const [confirm, setConfirm] = useState<Action>()
  const [busy, setBusy] = useState(false)
  const [listError, setListError] = useState(false)
  const [error, setError] = useState<string>()
  const [result, setResult] = useState<string>()
  const projectId = project.id
  const selectionKey = selected && `${selected.projectId}/${selected.id}`

  useEffect(() => {
    if (!slug) return
    let active = true
    setList(undefined)
    setListError(false)
    const load = () =>
      void spaceRequest<{ items: Release[]; sample: boolean }>('releases', { slug, op: 'list', id: projectId })
        .then((value) => {
          if (active) {
            setList(value)
            setListError(false)
          }
        })
        .catch(() => {
          if (active) setListError(true)
        })
    load()
    const timer = setInterval(load, 15_000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [slug, projectId, revision])

  useEffect(() => {
    if (!slug || !selected) return
    let active = true
    setDetail(undefined)
    spaceRequest<Detail>('releases', { slug, op: 'detail', id: selected.projectId, deployment: selected.id })
      .then((value) => {
        if (active) setDetail(value)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [slug, selected, revision])

  const statuses: Record<string, string> = {
    ready: t('就绪', 'Ready'),
    queued: t('排队中', 'Queued'),
    building: t('构建中', 'Building'),
    error: t('失败', 'Failed'),
    canceled: t('已取消', 'Canceled'),
  }
  const labels: Record<Action, string> = {
    cancel: t('取消构建', 'Cancel build'),
    redeploy: t('重新部署', 'Redeploy'),
    promote: t('发布到生产', 'Promote to production'),
    rollback: t('回滚到此部署', 'Roll back to this deployment'),
  }
  const errors: Record<string, string> = {
    forbidden: t('你没有执行此操作的权限。', 'You do not have permission for this action.'),
    not_found: t('找不到此部署或应用。', 'This deployment or app could not be found.'),
    conflict: t(
      '部署状态已变化，或服务器拒绝了此操作。请刷新后重试。',
      'The deployment changed or the server refused the action. Refresh and try again.',
    ),
    invalid_request: t('请求无效。', 'The request is invalid.'),
  }
  const date = (ms: number) => new Date(ms).toLocaleString(zh ? 'zh-CN' : 'en')
  const close = () => {
    select(undefined)
    setDetail(undefined)
    setLog(undefined)
    setConfirm(undefined)
    setError(undefined)
    setLogError(false)
  }

  async function readLog() {
    if (!slug || !selected || logBusy) return
    setLogBusy(true)
    setLogError(false)
    try {
      const page = await spaceRequest<Log>('releases', {
        slug,
        op: 'logs',
        id: selected.projectId,
        deployment: selected.id,
        after: log?.lines.at(-1)?.seq ?? 0,
      })
      setLog((previous) => ({ ...page, lines: [...(previous?.lines ?? []), ...page.lines].slice(-500) }))
    } catch {
      setLogError(true)
    } finally {
      setLogBusy(false)
    }
  }

  async function run() {
    if (!slug || !selected || !confirm || busy) return
    setBusy(true)
    setError(undefined)
    setResult(undefined)
    try {
      const result = await spaceRequest<{ domainPending?: boolean }>('releases', {
        slug,
        op: confirm,
        id: selected.projectId,
        deployment: selected.id,
      })
      setResult(
        result?.domainPending
          ? t('版本已切换，默认域名尚未绑定。请前往域名页重试。', 'Version switched. Retry the default domain in Domains.')
          : detail?.sample
            ? t('预览操作已记录。', 'Preview action recorded.')
            : t('操作已提交。', 'Action submitted.'),
      )
      setConfirm(undefined)
      setLog(undefined)
      refresh((value) => value + 1)
    } catch (e) {
      setConfirm(undefined)
      setError(e instanceof Error ? e.message : 'unavailable')
    } finally {
      setBusy(false)
    }
  }

  if (!slug) return null
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-xl font-semibold">{t('部署', 'Deployments')}</h2>
          {list?.sample && <Badge variant="secondary">{t('本地预览', 'Local preview')}</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => refresh((value) => value + 1)}>
            {t('刷新', 'Refresh')}
          </Button>
        </div>
      </div>
      {result && (
        <p role="status" className="text-sm text-muted-foreground">
          {result}
        </p>
      )}
      {view.buildsUnavailable && (
        <p className="text-sm text-muted-foreground">
          {t('本地预览未运行 Linux 构建服务，无法提交新构建。', 'Local preview has no Linux builder. New builds are unavailable.')}
        </p>
      )}
      {list?.sample && (
        <p className="text-sm text-muted-foreground">
          {t('预览部署和操作仅保存在本地模拟表中。', 'Preview deployments and actions are recorded in the local simulation only.')}
        </p>
      )}
      {listError ? (
        <p role="alert" className="text-sm text-destructive">
          {t('无法加载部署。', 'Could not load deployments.')}
        </p>
      ) : !list ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('正在加载部署…', 'Loading deployments…')}
        </p>
      ) : !list.items.length ? (
        <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
          {t('此范围内还没有部署。', 'No deployments in this scope yet.')}
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {list.items.map((item) => (
            <li key={`${item.projectId}/${item.id}`} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <button
                type="button"
                onClick={() => {
                  close()
                  select(item)
                }}
                className="min-w-0 rounded text-left hover:underline"
              >
                <span className="block truncate text-sm font-medium">{item.projectName}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">{item.id}</span>
              </button>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <time>{date(item.created)}</time>
                <Badge variant="outline">{statuses[item.state] ?? item.state}</Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open && !busy && !logBusy) close()
        }}
      >
        <DialogContent key={selectionKey} className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {selected?.projectName} · {t('部署详情', 'Deployment details')}
            </DialogTitle>
            <DialogDescription className="break-all font-mono">{selected?.id}</DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {errors[error] ?? t('暂时无法执行请求。', 'The request is temporarily unavailable.')}
            </p>
          )}
          {!detail && !error && (
            <p role="status" className="text-sm text-muted-foreground">
              {t('正在加载详情…', 'Loading details…')}
            </p>
          )}
          {detail && (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Badge variant="outline">{statuses[detail.state] ?? detail.state}</Badge>
                {detail.sample && <Badge variant="secondary">{t('本地预览', 'Local preview')}</Badge>}
                {detail.current && <Badge>{t('当前生产部署', 'Current production deployment')}</Badge>}
                <span>{detail.target === 'production' ? t('生产', 'Production') : t('预览', 'Preview')}</span>
                <time>{date(detail.created)}</time>
              </div>
              {selected?.url && !detail.sample && (
                <a className="break-all text-sm underline" href={selected.url} target="_blank" rel="noreferrer">
                  {t('打开部署', 'Open deployment')}
                </a>
              )}
              {detail.logs && (
                <div className="space-y-2 rounded-xl border p-3">
                  <h3 className="text-sm font-medium">{t('构建日志', 'Build logs')}</h3>
                  {logError && (
                    <p role="alert" className="text-sm text-destructive">
                      {t('无法加载日志。', 'Could not load logs.')}
                    </p>
                  )}
                  {log?.sample && (
                    <p className="text-sm text-muted-foreground">
                      {t('模拟部署未运行真实构建。', 'Simulated deployments do not run a real build.')}
                    </p>
                  )}
                  {log &&
                    !log.sample &&
                    (log.lines.length ? (
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-3 text-xs">
                        {log.lines.map((line) => line.text).join('\n')}
                      </pre>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t('暂无日志。', 'No log lines yet.')}</p>
                    ))}
                  {(!log || !log.complete || logError) && (
                    <Button variant="outline" size="sm" disabled={logBusy} onClick={() => void readLog()}>
                      {logBusy
                        ? t('正在加载…', 'Loading…')
                        : log?.more
                          ? t('加载更多', 'Load more')
                          : log
                            ? t('查看新日志', 'Check for new lines')
                            : t('查看日志', 'View logs')}
                    </Button>
                  )}
                </div>
              )}
              {confirm && (
                <p role="status" className="rounded-xl bg-muted p-3 text-sm">
                  {t('确认执行', 'Confirm action')} · {labels[confirm]}
                </p>
              )}
              <DialogFooter className="flex-wrap">
                {confirm ? (
                  <>
                    <Button variant="outline" disabled={busy} onClick={() => setConfirm(undefined)}>
                      {t('返回', 'Back')}
                    </Button>
                    <Button disabled={busy} onClick={() => void run()}>
                      {busy ? t('正在提交…', 'Submitting…') : labels[confirm]}
                    </Button>
                  </>
                ) : (
                  detail.actions.map((action) => (
                    <Button key={action} variant="outline" onClick={() => setConfirm(action)}>
                      {labels[action]}
                    </Button>
                  ))
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
