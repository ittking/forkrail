import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import type { AutomationChange, AutomationGroup, AutomationList, AutomationRow } from '#/server/space-automation'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs'

const labels: Record<AutomationGroup, [string, string]> = {
  schedules: ['定时任务', 'Schedules'],
  workflows: ['工作流', 'Workflows'],
  queues: ['队列', 'Queues'],
  deploy_hooks: ['部署钩子', 'Deploy hooks'],
  webhooks: ['通知 Webhook', 'Notification webhooks'],
}
const statuses = {
  active: ['已启用', 'Active'],
  inactive: ['已停用', 'Inactive'],
  running: ['运行中', 'Running'],
  waiting: ['等待中', 'Waiting'],
  completed: ['已完成', 'Completed'],
  failed: ['失败', 'Failed'],
  cancelled: ['已取消', 'Cancelled'],
} as const
const commands = {
  schedule_run: ['立即运行', 'Run now'],
  schedule_enable: ['启用', 'Enable'],
  schedule_disable: ['停用', 'Disable'],
  workflow_cancel: ['取消运行', 'Cancel run'],
  workflow_rerun: ['重新运行', 'Run again'],
  queue_retry: ['重试失败消息', 'Retry failed messages'],
  deploy_hook_remove: ['移除部署钩子', 'Remove deploy hook'],
  webhook_remove: ['移除 Webhook', 'Remove webhook'],
  deploy_hook_create: ['添加部署钩子', 'Add deploy hook'],
  webhook_create: ['添加 Webhook', 'Add webhook'],
  webhook_test: ['发送测试事件', 'Send test event'],
} as const
const errors = {
  forbidden: ['你没有权限执行此操作。', 'You don’t have permission to do this.'],
  not_found: ['找不到应用或自动化条目。', 'The app or automation item could not be found.'],
  invalid_request: ['请检查输入内容。', 'Check the information you entered.'],
  conflict: ['数据已更新，请刷新后重试。', 'The data changed. Refresh and try again.'],
  unavailable: ['此操作暂不可用。', 'This action is unavailable.'],
} as const
type Pending = { op: keyof typeof commands; row?: AutomationRow }
const ALL = 'all'

export function SpaceAutomation({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { i18n } = useTranslation()
  const lang = (i18n.resolvedLanguage ?? i18n.language ?? 'en').startsWith('zh') ? 0 : 1
  const word = (zh: string, en: string) => (lang ? en : zh)
  const slug = view.current?.slug
  const [group, setGroup] = useState<AutomationGroup>('schedules')
  const [filter, setFilter] = useState(ALL)
  const id = project?.id ?? (view.projects.some((p) => p.id === filter) ? filter : undefined)
  const filterId = useId()
  const nameId = useId()
  const urlId = useId()
  const [revision, refresh] = useState(0)
  const key = JSON.stringify([slug, id, group, revision])
  const [load, setLoad] = useState<{ key: string; result?: AutomationList; error?: string }>()
  const [pending, setPending] = useState<Pending>()
  const [name, setName] = useState('')
  const [endpoint, setEndpoint] = useState('')
  const [credential, showCredential] = useState<{ scope: string; kind: 'callback' | 'signing'; value: string }>()
  const activeCredential = credential?.scope === JSON.stringify([slug, id]) ? credential : undefined
  const [busy, setBusy] = useState(false)
  const errorText = (code: string) => (Object.hasOwn(errors, code) ? errors[code as keyof typeof errors] : errors.unavailable)[lang]
  const result = load?.key === key ? load.result : undefined
  const problem = load?.key === key ? load.error : undefined
  useEffect(() => {
    if (!slug) return
    let active = true
    spaceRequest<AutomationList>('automation', { slug, op: group, ...(id ? { id } : {}) })
      .then((result) => {
        if (active) setLoad({ key, result })
      })
      .catch((error) => {
        if (active) setLoad({ key, error: error instanceof Error ? error.message : 'unavailable' })
      })
    return () => {
      active = false
    }
  }, [slug, id, group, key])

  if (!slug) return null
  const create = pending?.op === 'deploy_hook_create' || pending?.op === 'webhook_create'

  async function apply(e: React.FormEvent) {
    e.preventDefault()
    if (!pending || busy || (create && !name.trim())) return
    const projectId = pending.row ? pending.row.projectId : id
    if (create) showCredential(undefined)
    setBusy(true)
    try {
      const answer = await spaceRequest<AutomationChange>('automation', {
        slug,
        op: pending.op,
        ...(projectId ? { id: projectId } : {}),
        ...(pending.row ? { target: pending.row.id } : {}),
        ...(create ? { name: name.trim() } : {}),
        ...(pending.op === 'webhook_create' && !result?.sample ? { url: endpoint.trim() } : {}),
      })
      const selection = JSON.stringify([slug, id])
      if (answer.callback) showCredential({ scope: selection, kind: 'callback', value: answer.callback })
      else if (answer.signingSecret) showCredential({ scope: selection, kind: 'signing', value: answer.signingSecret })
      if (pending.op === 'webhook_test' && !answer.ok)
        toast.error(
          answer.status
            ? word(`投递失败（HTTP ${answer.status}）。`, `Delivery failed (HTTP ${answer.status}).`)
            : word('测试投递失败。', 'Test delivery failed.'),
        )
      else toast.success(result?.sample ? word('预览操作已完成。', 'Preview action completed.') : word('操作已提交。', 'Action submitted.'))
      setPending(undefined)
      refresh((n) => n + 1)
    } catch (error) {
      toast.error(errorText(error instanceof Error ? error.message : 'unavailable'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">{word('自动化', 'Automation')}</h2>
          <p className="text-sm text-muted-foreground">
            {project?.name ?? word('查看和管理此工作空间的应用自动化。', 'Inspect and manage automation for apps in this workspace.')}
          </p>
        </div>
        {!project && (
          <div className="space-y-1">
            <Label htmlFor={filterId}>{word('应用', 'App')}</Label>
            <Select value={id ?? ALL} onValueChange={setFilter}>
              <SelectTrigger id={filterId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={ALL}>{word('所有应用', 'All apps')}</SelectItem>
                {view.projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </header>

      <Tabs value={group} onValueChange={(value) => setGroup(value as AutomationGroup)}>
        <TabsList className="h-auto flex-wrap justify-start">
          {(Object.keys(labels) as AutomationGroup[]).map((g) => (
            <TabsTrigger key={g} value={g}>
              {labels[g][lang]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={group} className="space-y-3">
          {result?.sample && (
            <p className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
              <Badge className="me-2" variant="secondary">
                {word('预览', 'Preview')}
              </Badge>
              {word(
                '这里使用模拟数据。操作不会运行真实任务、构建或发送通知。',
                'This preview uses simulated data. Actions do not run jobs, start deployments, or send notifications.',
              )}
            </p>
          )}
          {problem ? (
            <div role="alert" className="flex items-center gap-3 text-sm">
              {errorText(problem)}
              <Button variant="outline" size="sm" onClick={() => refresh((n) => n + 1)}>
                {word('重试', 'Retry')}
              </Button>
            </div>
          ) : !result ? (
            <p role="status" className="text-sm text-muted-foreground">
              {word('正在加载…', 'Loading…')}
            </p>
          ) : (
            <div className="space-y-3">
              {result.partial && (
                <p role="status" className="text-sm text-muted-foreground">
                  {word(
                    '只显示部分结果。请选择单个应用查看完整信息，或重试。',
                    'Showing partial results. Select an app for its full results, or try again.',
                  )}
                </p>
              )}
              {!result.available && (
                <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                  {word('暂时无法读取此应用的自动化数据。', 'Automation data is temporarily unavailable.')}
                </p>
              )}
              {!result.sample && group === 'deploy_hooks' && (
                <p className="text-sm text-muted-foreground">
                  {word(
                    '选择已连接 Git 且配置 HTTPS 控制台的应用以创建钩子。回调地址只显示一次。',
                    'Select a Git-connected app with an HTTPS console to create a hook. The callback URL is shown once.',
                  )}
                </p>
              )}
              {!result.sample && group === 'webhooks' && (
                <p className="text-sm text-muted-foreground">
                  {word(
                    '选择应用以订阅部署成功和失败事件。签名密钥只显示一次。',
                    'Select an app to subscribe to successful and failed deployments. The signing secret is shown once.',
                  )}
                </p>
              )}
              {result.create && !pending && (
                <Button
                  size="sm"
                  onClick={() => {
                    setName('')
                    setEndpoint('')
                    setPending({ op: result.create! })
                  }}
                >
                  {commands[result.create][lang]}
                </Button>
              )}
              {result.available && !result.rows.length && (
                <p className="rounded-lg border p-4 text-sm text-muted-foreground">{word('没有可显示的条目。', 'No items to show.')}</p>
              )}
              {!!result.rows.length && (
                <ul className="divide-y rounded-xl border">
                  {result.rows.map((row) => (
                    <li key={`${row.projectId ?? ALL}:${row.id}`} className="flex flex-wrap items-center justify-between gap-3 p-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="break-all font-medium">{row.name}</span>
                          <Badge variant="secondary">{statuses[row.status][lang]}</Badge>
                        </div>
                        <p className="break-all text-sm text-muted-foreground">
                          {[
                            !project ? (row.projectName ?? word('工作空间', 'Workspace')) : '',
                            row.detail,
                            row.count === undefined
                              ? ''
                              : group === 'queues'
                                ? word(`${row.count} 条失败消息`, `${row.count} failed messages`)
                                : word(`已运行 ${row.count} 次`, `${row.count} runs`),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      {!!row.actions.length && (
                        <div className="flex flex-wrap gap-2">
                          {row.actions.map((op) => (
                            <Button key={op} size="sm" variant="outline" onClick={() => setPending({ op, row })}>
                              {commands[op][lang]}
                            </Button>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <Dialog
        open={!!pending}
        onOpenChange={(open) => {
          if (!open && !busy) setPending(undefined)
        }}
      >
        <DialogContent>
          <form className="space-y-4" onSubmit={apply}>
            <DialogHeader>
              <DialogTitle>{pending ? commands[pending.op][lang] : word('自动化', 'Automation')}</DialogTitle>
              <DialogDescription>
                {result?.sample
                  ? word('仅修改本地预览数据。', 'Only local preview data will change.')
                  : pending?.op === 'queue_retry'
                    ? word('最多重新投递 20 条失败消息。', 'Retry delivery of up to 20 failed messages.')
                    : word('此变更将对所选应用生效。', 'This change applies to the selected app.')}
              </DialogDescription>
            </DialogHeader>
            {create && (
              <div className="space-y-2">
                <Label htmlFor={nameId}>{word('名称', 'Name')}</Label>
                <Input id={nameId} value={name} maxLength={64} onChange={(e) => setName(e.target.value)} />
              </div>
            )}
            {pending?.op === 'webhook_create' && !result?.sample && (
              <div className="space-y-2">
                <Label htmlFor={urlId}>{word('HTTPS 接收地址', 'HTTPS endpoint')}</Label>
                <Input id={urlId} type="url" value={endpoint} maxLength={2048} required onChange={(e) => setEndpoint(e.target.value)} />
              </div>
            )}
            {pending?.row && <p className="break-all text-sm text-muted-foreground">{pending.row.name}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setPending(undefined)}>
                {word('返回', 'Back')}
              </Button>
              <Button type="submit" disabled={busy || (create && !name.trim())}>
                {busy ? word('正在提交…', 'Submitting…') : word('确认', 'Confirm')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!activeCredential}
        onOpenChange={(open) => {
          if (!open) showCredential(undefined)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {activeCredential?.kind === 'callback'
                ? word('部署钩子回调地址', 'Deploy hook callback URL')
                : word('Webhook 签名密钥', 'Webhook signing secret')}
            </DialogTitle>
            <DialogDescription>
              {activeCredential?.kind === 'callback'
                ? word(
                    '使用 POST 触发部署。请妥善保存，此地址只显示一次。',
                    'Use POST to trigger a deployment. Save this URL securely. It is shown once.',
                  )
                : word(
                    '请妥善保管密钥，用它验证投递签名。此密钥只显示一次。',
                    'Keep this secret secure and use it to verify delivery signatures. It is shown once.',
                  )}
            </DialogDescription>
          </DialogHeader>
          <code className="select-all break-all rounded-md border p-3 text-xs">{activeCredential?.value}</code>
          <DialogFooter>
            <Button onClick={() => showCredential(undefined)}>{word('完成', 'Done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
