import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { useTranslation } from 'react-i18next'
import { Database, Files, ListTree, Plus, RefreshCw } from 'lucide-react'
import { SPACE_FILE_DOWNLOAD_BYTES, SPACE_FILE_UPLOAD_BYTES, SPACE_FILE_UPLOAD_PATH_LENGTH } from '#/lib/space-storage-limits'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog'
import { Input } from './ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'
import { Textarea } from './ui/textarea'

type Kind = 'database' | 'files' | 'edge-config'
type Resource = {
  id: string
  projectId: string
  kind: Kind
  name: string
  setting: string
  created: number
  revision: number
  count: number
}
type Inventory = {
  preview: boolean
  available: boolean
  resources: Resource[]
}
type Detail = Resource & {
  entries: { name: string; bytes: number; value?: string }[]
  connected?: boolean
  more?: boolean
  bytes?: number
}
type Words = (zh: string, en: string) => string
type Call = <T>(op: string, body?: Record<string, unknown>) => Promise<T>

const groups = [
  ['database', Database, '数据库', 'Databases'],
  ['files', Files, '文件存储', 'Files'],
  ['edge-config', ListTree, '边缘配置', 'Edge Config'],
] as const
const settings = {
  database: ['postgres', 'redis', 'sqlite'],
  files: ['private', 'public'],
  'edge-config': ['json'],
}
function settingName(value: string, t: Words) {
  return (
    {
      postgres: 'PostgreSQL',
      sqlite: 'SQLite',
      redis: 'Redis',
      json: 'JSON',
      private: t('私有', 'Private'),
      public: t('公开', 'Public'),
    }[value] ?? value
  )
}
function problem(error: unknown, t: Words) {
  const code = error instanceof Error ? error.message : ''
  return (
    {
      forbidden: t('你没有执行此操作的权限。', 'You do not have permission for this action.'),
      not_found: t('应用或存储资源已不存在。', 'The app or storage resource no longer exists.'),
      invalid_request: t('请检查名称、内容和大小限制。', 'Check the name, content and size limits.'),
      conflict: t('资源已更改，请刷新后重试。', 'The resource changed. Refresh and try again.'),
    }[code] ?? t('存储服务暂不可用。', 'Storage is currently unavailable.')
  )
}
function Picker({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: [string, string][]
  onChange: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {options.map(([key, text]) => (
          <SelectItem key={key} value={key}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function SpaceStorage({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  if (!view.current) return null
  return <StoragePage key={JSON.stringify([view.user.id, view.current.id, view.current.role, project?.id])} view={view} project={project} />
}

function StoragePage({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { i18n } = useTranslation()
  const t: Words = (zh, en) => (i18n.language?.startsWith('zh') ? zh : en)
  const [filter, setFilter] = useState('*')
  const [kind, setKind] = useState<Kind>('database')
  const [create, setCreate] = useState(false)
  const [selected, setSelected] = useState<Resource>()
  const space = view.current!
  const scope = ['space-storage', view.user.id, space.id, space.role] as const
  const id = project?.id ?? (filter === '*' ? undefined : filter)
  const call: Call = (op, body = {}) => spaceRequest('storage', { ...body, slug: space.slug, op })
  const client = useQueryClient()
  const list = useQuery({
    queryKey: [...scope, 'list', id],
    queryFn: () => call<Inventory>('list', { id }),
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
  })
  const manager = space.role === 'owner' || space.role === 'admin'
  const refresh = () => client.invalidateQueries({ queryKey: scope })
  const projects = project ? [project] : view.projects
  // A newly mounted observer must receive fresh authorization before showing cached data.
  const inventory = list.isFetchedAfterMount && !list.isError ? list.data : undefined
  const available = inventory?.available
  const preview = inventory?.preview === true
  const mode = preview ? 'sample' : 'vps'
  const canWrite = manager || (preview && space.role === 'developer')
  const resources = inventory?.resources.filter((r) => r.kind === kind) ?? []
  const section = groups.find((g) => g[0] === kind)!
  const title = t(section[2], section[3])
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {project ? <h2 className="text-xl font-semibold">{t('存储', 'Storage')}</h2> : <h1 className="display text-3xl">{t('存储', 'Storage')}</h1>}
          <p className="text-sm text-muted-foreground">
            {project ? project.name : t('管理此工作空间各应用的存储资源。', 'Manage storage across apps in this workspace.')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!project && (
            <Picker
              label={t('筛选应用', 'Filter by app')}
              value={filter}
              options={[['*', t('全部应用', 'All apps')], ...projects.map((p) => [p.id, p.name] as [string, string])]}
              onChange={(value) => {
                setFilter(value)
                setSelected(undefined)
              }}
            />
          )}
          <Button variant="outline" size="sm" onClick={() => void refresh()} aria-label={t('刷新存储', 'Refresh storage')}>
            <RefreshCw />
          </Button>
        </div>
      </div>
      {inventory?.preview && (
        <p className="rounded-lg border bg-muted/35 p-3 text-sm">
          <Badge variant="secondary" className="me-2">
            {t('本地预览', 'Local preview')}
          </Badge>
          {t(
            '这里的资源和操作均为模拟，不连接真实数据库或存储服务。',
            'Resources and operations here are simulated. No live database or storage service is connected.',
          )}
        </p>
      )}
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {problem(list.error, t)}
        </p>
      ) : !inventory ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('正在加载…', 'Loading…')}
        </p>
      ) : !available ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          {t('此实例尚未提供工作空间隔离的存储服务。', 'Workspace-isolated storage is unavailable on this instance.')}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs className="min-w-0 max-w-full overflow-x-auto" value={kind} onValueChange={(v) => setKind(v as Kind)}>
              <TabsList aria-label={t('存储类型', 'Storage type')}>
                {groups.map(([key, Icon, zh, en]) => (
                  <TabsTrigger key={key} value={key}>
                    <Icon />
                    {t(zh, en)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            {canWrite && projects.length > 0 && (
              <Dialog open={create} onOpenChange={setCreate}>
                <DialogTrigger asChild>
                  <Button size="sm">
                    <Plus />
                    {t('新建', 'Create')}
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{t('新建存储资源', 'Create a storage resource')}</DialogTitle>
                    <DialogDescription>
                      {title}{preview && t(' · 本地预览', ' · Local preview')}
                    </DialogDescription>
                  </DialogHeader>
                  <CreateForm
                    key={`${mode}:${kind}:${id ?? '*'}`}
                    kind={kind}
                    preview={preview}
                    projects={projects}
                    initial={id}
                    call={call}
                    t={t}
                    done={() => {
                      setCreate(false)
                      void refresh()
                    }}
                  />
                </DialogContent>
              </Dialog>
            )}
          </div>
          {resources.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
              {t('当前筛选范围没有此类资源。', 'There are no resources of this type in the current selection.')}
            </p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {resources.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="break-all text-sm font-medium">{r.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {projects.find((p) => p.id === r.projectId)?.name} · {settingName(r.setting, t)}
                      {preview && r.kind !== 'database' && ` · ${r.count} ${r.kind === 'files' ? t('个文件', 'files') : t('条配置', 'entries')}`}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setSelected(r)}>
                    {t('查看详情', 'View details')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {selected && available && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSelected(undefined)
          }}
        >
          <DialogContent className="max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{selected.name}</DialogTitle>
              <DialogDescription>
                {preview ? t('存储详情 · 本地预览', 'Storage details · Local preview') : t('存储详情', 'Storage details')}
              </DialogDescription>
            </DialogHeader>
            <ResourceDetail
              key={`${mode}:${selected.id}`}
              preview={preview}
              call={call}
              t={t}
              item={selected}
              scope={[...scope, mode]}
              canWrite={canWrite}
              canDelete={manager}
              changed={refresh}
              deleted={() => {
                setSelected(undefined)
                void refresh()
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}

function CreateForm({
  kind,
  preview,
  projects,
  initial,
  call,
  t,
  done,
}: {
  kind: Kind
  preview: boolean
  projects: SpaceProject[]
  initial?: string
  call: Call
  t: Words
  done: () => void
}) {
  const [id, setId] = useState(initial ?? projects[0]?.id ?? '')
  const choices = preview ? settings[kind] : settings[kind].slice(0, 1)
  const [setting, setSetting] = useState(choices[0])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name')
    setBusy(true)
    setError(undefined)
    try {
      await call('create', { id, kind, name, setting })
      done()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="grid gap-3" onSubmit={submit}>
      <Picker label={t('关联应用', 'App')} value={id} onChange={setId} options={projects.map((p) => [p.id, p.name])} />
      {choices.length > 1 && (
        <Picker
          label={t('类型或访问方式', 'Type or access')}
          value={setting}
          onChange={setSetting}
          options={choices.map((s) => [s, settingName(s, t)])}
        />
      )}
      <label className="grid gap-1 text-sm">
        {t('资源名称', 'Resource name')}
        <Input name="name" maxLength={48} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,47}" required />
      </label>
      {!!error && (
        <p role="alert" className="text-sm text-destructive">
          {problem(error, t)}
        </p>
      )}
      <Button disabled={busy || !id}>{preview ? t('创建预览资源', 'Create preview resource') : t('创建资源', 'Create resource')}</Button>
    </form>
  )
}

function ResourceDetail({
  call,
  preview,
  t,
  item,
  scope,
  canWrite,
  canDelete,
  changed,
  deleted,
}: {
  call: Call
  preview: boolean
  t: Words
  item: Resource
  scope: readonly string[]
  canWrite: boolean
  canDelete: boolean
  changed: () => Promise<void>
  deleted: () => void
}) {
  const base = { id: item.projectId, resource: item.id }
  const detail = useQuery({
    queryKey: [...scope, 'detail', item.projectId, item.id],
    queryFn: () => call<Detail>('detail', base),
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
  })
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<unknown>()
  const [editing, setEditing] = useState<{ entry: string; value: string }>()
  const row = detail.isFetchedAfterMount && !detail.isError ? detail.data : undefined
  async function run(task: () => Promise<void>) {
    setBusy(true)
    setError(undefined)
    try {
      await task()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  function mutate(op: string, data = {}) {
    return run(async () => {
      try {
        await call(op, { ...base, ...data, revision: row?.revision })
      } catch (error) {
        await changed()
        throw error
      }
      if (op === 'delete') deleted()
      else {
        setEditing(undefined)
        await changed()
      }
    })
  }
  const download = (entry: string) =>
    run(async () => {
      const r = await call<{ name: string; base64: string }>('download', {
        ...base,
        entry,
      })
      const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
      const a = document.createElement('a')
      a.href = url
      a.download = r.name.split('/').at(-1) ?? 'file'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    })
  if (!row)
    return (
      <p role={detail.isError ? 'alert' : 'status'} className="text-sm">
        {detail.isError ? problem(detail.error, t) : t('正在加载…', 'Loading…')}
      </p>
    )
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {row.name} · {settingName(row.setting, t)}
      </p>
      {(!!error || detail.isError) && (
        <p role="alert" className="text-sm text-destructive">
          {problem(error ?? detail.error, t)}
        </p>
      )}
      {canWrite && (
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void mutate('rename', {
              name: new FormData(e.currentTarget).get('rename'),
            })
          }}
        >
          <label className="grid flex-1 gap-1 text-sm">
            {t('名称', 'Name')}
            <Input key={row.name} name="rename" defaultValue={row.name} maxLength={48} required />
          </label>
          <Button size="sm" variant="outline" disabled={busy}>
            {t('重命名', 'Rename')}
          </Button>
        </form>
      )}
      {row.kind === 'database' && (
        <p className="text-sm text-muted-foreground">
          {preview
            ? t('数据库仅提供预览记录，不生成连接地址或凭据。', 'The database is a preview record. It has no connection URL or credentials.')
            : t(
                '连接应用后会自动设置所需的环境变量。此处不显示数据库凭据。',
                'Connecting the app sets the required environment variables automatically. Database credentials are hidden here.',
              )}
          {typeof row.bytes === 'number' && ` · ${row.bytes.toLocaleString()} B`}
        </p>
      )}
      {!preview && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{row.connected ? t('已连接到此应用', 'Connected to this app') : t('尚未连接到此应用', 'Not connected to this app')}</span>
          {canWrite && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void mutate(row.connected ? 'disconnect' : 'connect')}>
              {row.connected ? t('断开连接', 'Disconnect') : t('连接到应用', 'Connect to app')}
            </Button>
          )}
        </div>
      )}
      {row.more && <p className="text-sm text-muted-foreground">{t('仅显示前 100 个文件。', 'Showing the first 100 files.')}</p>}
      {!preview && row.kind === 'files' && (
        <p className="text-sm text-muted-foreground">
          {t(
            '控制台可下载最多 1 MiB 的私有文件。更大的文件可通过已连接的应用读取。',
            'Download private files up to 1 MiB here. Use the connected app to read larger files.',
          )}
        </p>
      )}
      {row.entries.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {row.entries.map((entry) => (
            <li key={entry.name} className="grid gap-1 p-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="break-all font-mono">
                  {entry.name} <span className="text-xs text-muted-foreground">({entry.bytes} B)</span>
                </span>
                <div className="flex gap-1">
                  {row.kind === 'files' ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy || entry.bytes > SPACE_FILE_DOWNLOAD_BYTES}
                      onClick={() => void download(entry.name)}
                    >
                      {t('下载', 'Download')}
                    </Button>
                  ) : (
                    canWrite && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() =>
                          setEditing({
                            entry: entry.name,
                            value: entry.value ?? '',
                          })
                        }
                      >
                        {t('编辑', 'Edit')}
                      </Button>
                    )
                  )}
                  {canWrite && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => void mutate(row.kind === 'files' ? 'remove_file' : 'remove_item', { entry: entry.name })}
                    >
                      {t('移除', 'Remove')}
                    </Button>
                  )}
                </div>
              </div>
              {typeof entry.value === 'string' && (
                <pre className="overflow-auto whitespace-pre-wrap break-all text-xs text-muted-foreground">{entry.value}</pre>
              )}
            </li>
          ))}
        </ul>
      )}
      {canWrite && row.kind === 'files' && (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            const file = data.get('upload')
            const path = data.get('path')
            void run(async () => {
              if (!(file instanceof File) || !file.name || file.size > SPACE_FILE_UPLOAD_BYTES) throw new Error('invalid_request')
              const value = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())))
              await call('upload', {
                ...base,
                revision: row.revision,
                entry: path || file.name,
                value,
              })
              await changed()
            })
          }}
        >
          <label className="grid gap-1 text-sm">
            {preview ? t('预览文件（最多 4 KiB）', 'Preview file (up to 4 KiB)') : t('文件（最多 4 KiB）', 'File (up to 4 KiB)')}
            <Input name="upload" type="file" required />
          </label>
          <label className="grid gap-1 text-sm">
            {t('自定义路径（可选）', 'Custom path (optional)')}
            <Input name="path" maxLength={SPACE_FILE_UPLOAD_PATH_LENGTH} placeholder="assets/example.txt" />
          </label>
          <Button disabled={busy} size="sm">
            {t('上传', 'Upload')}
          </Button>
        </form>
      )}
      {canWrite && row.kind === 'edge-config' && (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            void mutate('set_item', {
              entry: data.get('entry'),
              value: data.get('value'),
            })
          }}
        >
          <label className="grid gap-1 text-sm">
            {t('配置键', 'Key')}
            <Input
              name="entry"
              maxLength={preview ? 48 : 256}
              value={editing?.entry ?? ''}
              onChange={(e) =>
                setEditing({
                  entry: e.target.value,
                  value: editing?.value ?? '',
                })
              }
              required
            />
          </label>
          <label className="grid gap-1 text-sm">
            {t('JSON 值（最多 4 KiB）', 'JSON value (up to 4 KiB)')}
            <Textarea
              name="value"
              maxLength={4096}
              value={editing?.value ?? ''}
              onChange={(e) =>
                setEditing({
                  entry: editing?.entry ?? '',
                  value: e.target.value,
                })
              }
              required
            />
          </label>
          <Button size="sm" disabled={busy}>
            {t('保存配置项', 'Save entry')}
          </Button>
        </form>
      )}
      {canDelete &&
        (confirm ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              {preview
                ? t('删除此预览资源及其内容？', 'Delete this preview resource and its contents?')
                : t('永久删除此资源及其数据？', 'Permanently delete this resource and its data?')}
            </span>
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => void mutate('delete')}>
              {t('确认删除', 'Confirm deletion')}
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(false)}>
              {t('取消', 'Cancel')}
            </Button>
          </div>
        ) : (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(true)}>
            {t('删除资源', 'Delete resource')}
          </Button>
        ))}
    </div>
  )
}
