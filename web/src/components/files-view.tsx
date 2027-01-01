import { copyText } from '#/lib/clipboard'
import { Trans, useTranslation } from 'react-i18next'
import { localizeError } from '#/i18n/errors'
/*
 * Files: making a store, and one store's page: its files (browse, upload, copy
 * a URL, delete), how to use it, the projects that use it, its tokens. The
 * install's stores are listed with its others (storage-view.tsx). Apps use a
 * store with `@vercel/blob` unchanged; Connect sets the token and the API URL
 * it reads. The ops are `lib/files.ts`'s.
 */

import { useRef, useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { useInfiniteQuery, useQuery } from '#/lib/react-query'
import { Ellipsis, File as FileIcon, Folder, FolderOpen, Plus, Upload } from 'lucide-react'
import { toast } from 'sonner'

import { Copyable, PageHeader, Panel, PanelHeader } from '#/components/common'
import { ProjectName, useProjectTitles } from '#/components/project-name'
import { CodeTabs, Detail, Step, StoreIcon, StoreStatus, StoreTabs } from '#/components/storage-ui'
import { ConfirmDialog } from '#/components/staged'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { RadioGroup, RadioGroupItem } from '#/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { askFiles, q } from '#/lib/api'
import { DEFAULT_PREFIX, type FilesAccess, type FilesBlob, type FilesConnected, type FilesDetail, type FilesPage, type FilesStore, type FilesTokenMade, type FilesUploadGrant, MAX_DELETE, baseName, pathnameProblem } from '#/lib/files'
import { ago, bytes, num, useNow } from '#/lib/format'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'

/** The most one upload from here may be: what one request takes. Apps send bigger files in parts. */
const MAX_UPLOAD = 100 * 1024 * 1024
const PATH_ERRORS = new Map([
  ['Give it a name.', 'storage.filePathNameRequired'],
  ['At most 950 characters.', 'storage.filePathTooLong'],
  ['No control characters or backslashes.', 'storage.filePathUnsupportedCharacters'],
  ['No empty, . or .. folders.', 'storage.filePathInvalidFolder'],
])
const NAME = /^[a-z0-9_-]{1,64}$/
const failed = (title: string, e: unknown, language: string) => toast.error(title, { description: localizeError((e as Error).message, language), duration: 15_000 })

/* ── making a store ────────────────────────────────────────── */

/** A new Files store: its name, and whether its files are public. */
export function CreateFilesDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [name, setName] = useState('')
  const [access, setAccess] = useState<FilesAccess>('public')
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const navigate = useNavigate()
  const create = async () => {
    setBusy(true)
    try {
      const made = await askFiles<FilesStore>({ op: 'create', name, access })
      await client.invalidateQueries({ queryKey: ['files'] })
      toast.success(t('storage.createdNamed', { name: made.name }))
      onClose()
      void navigate({ to: '/storage/files/$store', params: { store: made.id } })
    } catch (e) {
      failed(t('storage.notCreated'), e, i18n.language)
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('storage.filesCreate')}</DialogTitle>
          <DialogDescription>{t('storage.filesCreateHint')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="files-name">{t('common.name')}</FieldLabel>
            <Input id="files-name" value={name} autoFocus placeholder="uploads" onChange={(e) => setName(e.target.value.toLowerCase())} />
            <FieldDescription>{t('storage.nameCharacters')}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>{t('storage.access')}</FieldLabel>
            <RadioGroup value={access} onValueChange={(v) => setAccess(v as FilesAccess)} className="gap-2">
              {(
                [
                  ['public', t('storage.public'), t('storage.filesAnyoneWithUrl')],
                  ['private', t('storage.private'), t('storage.filesOnlyAppWithToken')],
                ] as const
              ).map(([value, label, text]) => (
                <label key={value} className={cn('flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5', access === value && 'border-foreground/40')}>
                  <RadioGroupItem value={value} className="mt-0.5" />
                  <span>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-muted-foreground">{text}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
            <FieldDescription>{t('storage.accessImmutable')}</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('storage.cancel')}
          </Button>
          <Button disabled={busy || !NAME.test(name)} onClick={() => void create()}>
            {busy ? t('storage.creating') : t('storage.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ── one store ───────────────────────────────────────────────── */

export const FILES_TABS = ['browse', 'quickstart', 'projects', 'tokens', 'settings'] as const
export type FilesTab = (typeof FILES_TABS)[number]

export function FilesStorePage({ id, folder, tab: asked }: { id: string; folder: string; tab?: FilesTab }) {
  const { t, i18n } = useTranslation()
  const { data: store } = useSuspenseQuery(q.filesStore(id))
  const now = useNow(store.now, 60_000)
  const role = useRole()
  const may = changesProjects(role)
  const [connecting, setConnecting] = useState(false)
  const navigate = useNavigate()
  // A new store opens on how to use it; one in use, on its files.
  const fresh = store.projects.length === 0 && (store.stats?.files ?? 0) === 0 && !folder
  const tab: FilesTab = asked ?? (fresh ? 'quickstart' : 'browse')
  const go = (t: FilesTab) => void navigate({ to: '/storage/files/$store', params: { store: id }, search: { tab: t }, replace: true })
  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <StoreIcon kind="files" />
            {store.name}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2">
            <span>{t('storage.kindFiles')} · {store.access === 'public' ? t('storage.public') : t('storage.private')}</span>
            <span className="text-subtle">·</span>
            <Copyable text={id} />
          </span>
        }
        actions={
          <>
            <StoreStatus paused={store.paused} />
            {may && (
              <Button variant="outline" onClick={() => setConnecting(true)}>
                <Plus />
                {t('storage.connectProject')}
              </Button>
            )}
          </>
        }
      />
      {!may && role && <p className="-mt-4 mb-6 max-w-2xl text-xs text-muted-foreground">{membersOnly(role, t('storage.permissionUploadFiles'), t)}</p>}
      {store.paused && (
        <p className="mb-6 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning">{t('storage.filesPaused')}</p>
      )}
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label={t('storage.size')} value={store.stats ? bytes(store.stats.bytes) : '–'} />
        <Stat label={t('storage.kindFiles')} value={store.stats ? num(store.stats.files) : '–'} />
        <Stat label={t('nav.projects')} value={num(store.projects.length)} />
        <Stat label={t('storage.created')} value={ago(Date.parse(store.createdAt), now, i18n.language)} />
      </div>
      <StoreTabs
        value={tab}
        onChange={go}
        tabs={[
          { id: 'browse', label: t('storage.browse') },
          { id: 'quickstart', label: t('storage.quickstart') },
          { id: 'projects', label: t('nav.projects'), count: store.projects.length },
          { id: 'tokens', label: t('storage.tokens'), count: store.tokens.length },
          { id: 'settings', label: t('nav.settings') },
        ]}
      />
      {tab === 'browse' && <Browser store={store} folder={folder} may={may} now={now} />}
      {tab === 'quickstart' && <Quickstart store={store} may={may} onConnect={() => setConnecting(true)} />}
      {tab === 'projects' && <Projects store={store} may={may} now={now} onConnect={() => setConnecting(true)} />}
      {tab === 'tokens' && <Tokens store={store} may={may} now={now} />}
      {tab === 'settings' && <Settings store={store} may={may} />}
      {connecting && <ConnectDialog store={store} onClose={() => setConnecting(false)} />}
    </>
  )
}

/** How to use the store: connect, install, code. */
function Quickstart({ store, may, onConnect }: { store: FilesDetail; may: boolean; onConnect: () => void }) {
  const { t, i18n } = useTranslation()
  const [made, setMade] = useState<FilesTokenMade | null>(null)
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const connected = store.projects.length > 0
  const api = made?.apiUrl ?? store.apiUrl ?? 'https://storage.…/_api'
  const token = made?.token ?? 'vercel_blob_rw_…'
  const create = async () => {
    setBusy(true)
    try {
      setMade(await askFiles<FilesTokenMade>({ op: 'token_create', id: store.id, label: 'Local development' }))
      await client.invalidateQueries({ queryKey: ['files'] })
      toast.success(t('storage.tokenCreated'), { description: t('storage.copyTokenNow') })
    } catch (e) {
      failed(t('storage.noTokenMade'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel className="px-5 py-6 sm:px-7">
      <ol>
        <Step n={1} title={t('storage.connectAProject')} done={connected}>
          {connected ? (
            <p className="text-sm text-muted-foreground">
              <Trans
                t={t}
                i18nKey="storage.filesProjectsToken"
                count={store.projects.length}
                components={{
                  projects: <span>{store.projects.map((c, i) => (
                    <span key={c.project}>
                      {i > 0 && (i18n.language === 'zh-CN' ? '、' : ', ')}
                      <ProjectName id={c.project} />
                    </span>
                  ))}</span>,
                }}
              />
            </p>
          ) : (
            may && (
              <Button size="sm" variant="outline" onClick={onConnect}>
                <Plus />
                {t('storage.connectProject')}
              </Button>
            )
          )}
        </Step>
        <Step n={2} title={t('storage.installSdk')}>
          <CodeTabs
            tabs={[
              { id: 'npm', label: 'npm', code: 'npm i @vercel/blob' },
              { id: 'pnpm', label: 'pnpm', code: 'pnpm add @vercel/blob' },
              { id: 'yarn', label: 'yarn', code: 'yarn add @vercel/blob' },
              { id: 'bun', label: 'bun', code: 'bun add @vercel/blob' },
            ]}
          />
        </Step>
        <Step n={3} title={t('storage.useIt')}>
          <CodeTabs
            secret={made?.token}
            tabs={[
              { id: 'ts', label: 'TypeScript', code: tsSnippet(store.access) },
              { id: 'env', label: '.env.local', code: `BLOB_READ_WRITE_TOKEN=${token}\nVERCEL_BLOB_API_URL=${api}` },
              { id: 'cli', label: 'CLI', code: `forkrail files put ${store.name} ./photo.png --pathname avatars/photo.png\nforkrail files ls ${store.name}` },
              {
                id: 'curl',
                label: 'cURL',
                code: `curl -X PUT "${api}/?pathname=hello.txt" \\\n  -H "authorization: Bearer ${made?.token ?? '$BLOB_READ_WRITE_TOKEN'}" \\\n  -H "x-api-version: 13" \\\n  --data-binary @hello.txt`,
              },
            ]}
          />
          <p className="mt-3 text-xs text-muted-foreground">
            <Trans
              t={t}
              i18nKey={may && !made ? 'storage.filesQuickstartToken' : 'storage.filesQuickstartLocal'}
              values={{ action: t(busy ? 'storage.filesCreatingInline' : 'storage.filesCreateTokenInline') }}
              components={{
                sdk: <span className="font-mono" />,
                cmd: <span className="font-mono" />,
                token: <button type="button" disabled={busy} onClick={() => void create()} className="font-medium text-foreground underline underline-offset-4 disabled:opacity-60" />,
              }}
            />
          </p>
        </Step>
      </ol>
    </Panel>
  )
}

function tsSnippet(access: FilesAccess): string {
  return `import { put, list } from '@vercel/blob'

// Upload: blob.url is where it's served
const blob = await put('avatars/user.png', file, { access: '${access}' })

// What's stored
const { blobs } = await list()`
}

/** The store's name, addresses and access, and deleting it. */
function Settings({ store, may }: { store: FilesDetail; may: boolean }) {
  const { t, i18n } = useTranslation()
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const client = useQueryClient()
  const navigate = useNavigate()
  const remove = async () => {
    try {
      await askFiles({ op: 'delete', id: store.id })
      await Promise.all([client.invalidateQueries({ queryKey: ['files'] }), client.invalidateQueries({ queryKey: ['env'] })])
      toast.success(t('storage.deletedNamed', { name: store.name }))
      void navigate({ to: '/storage' })
    } catch (e) {
      failed(t('storage.notDeleted'), e, i18n.language)
      return false
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <Panel>
        <PanelHeader title={t('storage.general')} />
        <Detail label={t('common.name')}>
          <span className="flex items-center gap-3">
            <span className="font-medium">{store.name}</span>
            {may && (
              <Button size="sm" variant="ghost" onClick={() => setRenaming(true)}>
                {t('storage.rename')}
              </Button>
            )}
          </span>
        </Detail>
        <Detail label="ID">
          <Copyable text={store.id} />
        </Detail>
        {store.url && (
          <Detail label={t('storage.filesUrl')}>
            <Copyable text={store.url} />
          </Detail>
        )}
        {store.apiUrl && (
          <Detail label={t('storage.apiUrl')}>
            <Copyable text={store.apiUrl} />
          </Detail>
        )}
        <Detail label={t('storage.access')}>{store.access === 'public' ? t('storage.filesPublicAccess') : t('storage.filesPrivateAccess')}</Detail>
      </Panel>
      {may && (
        <Panel className="border-error/30">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div>
              <p className="text-sm font-medium">{t('storage.deleteStore')}</p>
              <p className="text-xs text-muted-foreground">{t('storage.filesDeleteHint')}</p>
            </div>
            <Button variant="destructive" onClick={() => setDeleting(true)}>
              {t('storage.delete')}
            </Button>
          </div>
        </Panel>
      )}
      {renaming && <RenameDialog store={store} onClose={() => setRenaming(false)} />}
      {deleting && (
        <ConfirmDialog
          title={t('storage.deleteNamed', { name: store.name })}
          description={
            store.projects.length
              ? t('storage.filesDeleteWithProjects', { projects: store.projects.map((c) => c.project).join(', ') })
              : t('storage.filesDeleteConfirm')
          }
          label={t('storage.delete')}
          busy={t('storage.deleting')}
          destructive
          onConfirm={remove}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Panel className="px-5 py-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="tnum mt-1 text-xl font-semibold">{value}</p>
    </Panel>
  )
}

type Uploading = { key: string; name: string; pct: number }

/** Put `file` at `pathname` with a token good for that file only: straight to the store. */
function send(grant: FilesUploadGrant, file: File, onProgress: (pct: number) => void, offlineMessage: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('PUT', `${grant.apiUrl}/?pathname=${encodeURIComponent(grant.pathname)}`)
    x.setRequestHeader('authorization', `Bearer ${grant.token}`)
    x.setRequestHeader('x-api-version', '13')
    x.setRequestHeader('x-vercel-blob-access', grant.access)
    if (file.type) x.setRequestHeader('x-content-type', file.type)
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve()
      let message = `HTTP ${x.status}`
      try {
        message = (JSON.parse(x.responseText) as { error?: { message?: string } }).error?.message ?? message
      } catch {
        /* not JSON */
      }
      reject(new Error(message))
    }
    x.onerror = () => reject(new Error(offlineMessage))
    x.send(file)
  })
}

function Browser({ store, folder, may, now }: { store: FilesDetail; folder: string; may: boolean; now: number }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [uploads, setUploads] = useState<Uploading[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const [dragging, setDragging] = useState(false)
  const pages = useInfiniteQuery({
    queryKey: ['files', store.id, 'browse', folder],
    queryFn: ({ pageParam }) => askFiles<FilesPage>({ op: 'browse', id: store.id, prefix: folder, limit: 100, ...(pageParam ? { cursor: pageParam } : {}) }),
    initialPageParam: '' as string,
    getNextPageParam: (last) => (last.hasMore && last.cursor ? last.cursor : undefined),
    enabled: !!store.url,
  })
  const folders = [...new Set(pages.data?.pages.flatMap((p) => p.folders ?? []) ?? [])]
  const files: FilesBlob[] = pages.data?.pages.flatMap((p) => p.blobs) ?? []
  const open = (f: string) => void navigate({ to: '/storage/files/$store', params: { store: store.id }, search: f ? { folder: f } : {} })
  const crumbs = folder.split('/').filter(Boolean)
  const refresh = () => client.invalidateQueries({ queryKey: ['files', store.id] })

  const upload = async (file: File, overwrite = false) => {
    const pathname = folder + file.name
    const problem = pathnameProblem(pathname)
    if (problem) {
      const key = PATH_ERRORS.get(problem)
      return void toast.error(t('storage.fileCannotUpload', { name: file.name }), {
        description: key ? t(key) : localizeError(problem, i18n.language),
      })
    }
    if (file.size > MAX_UPLOAD) return void toast.error(t('storage.fileTooLarge', { name: file.name }), { description: t('storage.filesLargeUploadHint') })
    const key = `${pathname}:${Date.now()}`
    setUploads((u) => [...u, { key, name: file.name, pct: 0 }])
    try {
      const grant = await askFiles<FilesUploadGrant>({ op: 'upload_token', id: store.id, pathname, overwrite, ...(file.type ? { content_type: file.type } : {}) })
      await send(grant, file, (pct) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct } : x))), t('storage.uploadUnreachable'))
      void refresh()
    } catch (e) {
      const message = (e as Error).message
      if (!overwrite && /already exists/.test(message)) {
        toast.error(t('storage.fileAlreadyExists', { name: file.name }), { action: { label: t('storage.replace'), onClick: () => void upload(file, true) }, duration: 15_000 })
      } else failed(t('storage.fileNotUploaded', { name: file.name }), e, i18n.language)
    } finally {
      setUploads((u) => u.filter((x) => x.key !== key))
    }
  }
  const uploadAll = (list: FileList | null) => {
    for (const f of Array.from(list ?? [])) void upload(f)
  }
  const remove = async (urls: string[]) => {
    try {
      for (let i = 0; i < urls.length; i += MAX_DELETE) await askFiles({ op: 'delete_files', id: store.id, urls: urls.slice(i, i + MAX_DELETE) })
      setPicked(new Set())
      await refresh()
      toast.success(t('storage.filesDeleted', { count: urls.length }))
    } catch (e) {
      failed(t('storage.notDeleted'), e, i18n.language)
      return false
    }
  }
  const all = files.length > 0 && files.every((f) => picked.has(f.url))
  const toggle = (url: string) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(url)) n.delete(url)
      else n.add(url)
      return n
    })

  return (
    <Panel
      className={cn(dragging && 'ring-2 ring-signal-line')}
      onDragOver={(e) => {
        if (!may || !store.url || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={(e) => {
        if (!may || !store.url) return
        e.preventDefault()
        setDragging(false)
        uploadAll(e.dataTransfer.files)
      }}
    >
      <PanelHeader
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-1">
            <button type="button" className={cn('hover:underline', crumbs.length && 'text-muted-foreground')} onClick={() => open('')}>
              {t('storage.kindFiles')}
            </button>
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-1">
                <span className="text-subtle">/</span>
                <button type="button" className={cn('hover:underline', i < crumbs.length - 1 && 'text-muted-foreground')} onClick={() => open(`${crumbs.slice(0, i + 1).join('/')}/`)}>
                  {c}
                </button>
              </span>
            ))}
          </span>
        }
        description={store.url ? (may ? t('storage.dropFiles') : undefined) : t('storage.noStorageAddress')}
        actions={
          may &&
          store.url && (
            <>
              {picked.size > 0 && (
                <Button size="sm" variant="outline" onClick={() => setDeleting([...picked])}>
                  {t('storage.deleteSelected', { count: picked.size })}
                </Button>
              )}
              <Button size="sm" onClick={() => input.current?.click()}>
                <Upload />
                {t('storage.upload')}
              </Button>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  uploadAll(e.target.files)
                  e.target.value = ''
                }}
              />
            </>
          )
        }
      />
      {!store.url ? null : pages.isPending ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">{t('storage.loading')}</p>
      ) : pages.isError ? (
        <p className="px-5 py-4 text-sm text-error">{localizeError(pages.error.message, i18n.language)}</p>
      ) : folders.length === 0 && files.length === 0 && uploads.length === 0 ? (
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <FolderOpen className="size-6 text-subtle" />
          <p className="mt-3 text-sm font-medium">{folder ? t('storage.emptyFolder') : t('storage.noFiles')}</p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">{t('storage.filesUploadHint')}</p>
        </div>
      ) : (
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="w-10 py-2.5 pl-5">{may && <Checkbox aria-label={t('storage.selectAllFiles')} checked={all} onCheckedChange={(on) => setPicked(on ? new Set(files.map((f) => f.url)) : new Set())} />}</th>
                <th className="px-3 py-2.5 font-medium">{t('common.name')}</th>
                <th className="px-3 py-2.5 font-medium">{t('storage.size')}</th>
                <th className="px-3 py-2.5 font-medium">{t('storage.uploaded')}</th>
                <th className="w-12 py-2.5 pr-5" />
              </tr>
            </thead>
            <tbody>
              {uploads.map((u) => (
                <tr key={u.key} className="border-b">
                  <td className="py-2.5 pl-5" />
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-2 text-muted-foreground">
                      <Upload className="size-4 shrink-0" />
                      <span className="truncate">{u.name}</span>
                    </span>
                  </td>
                  <td className="tnum px-3 py-2.5 text-muted-foreground" colSpan={3}>
                    {t('storage.uploadProgress', { progress: u.pct })}
                  </td>
                </tr>
              ))}
              {folders.map((f) => (
                <tr key={f} className="cursor-pointer border-b hover:bg-muted/60" onClick={() => open(f)}>
                  <td className="py-2.5 pl-5" />
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-2 font-medium">
                      <Folder className="size-4 shrink-0 text-muted-foreground" />
                      {baseName(f)}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-subtle">–</td>
                  <td className="px-3 py-2.5 text-subtle">–</td>
                  <td className="py-2.5 pr-5" />
                </tr>
              ))}
              {files.map((f) => (
                <tr key={f.url} className="border-b last:border-0 hover:bg-muted/60">
                  <td className="py-2.5 pl-5">{may && <Checkbox aria-label={t('storage.selectFile', { name: f.pathname })} checked={picked.has(f.url)} onCheckedChange={() => toggle(f.url)} />}</td>
                  <td className="max-w-0 px-3 py-2.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                      {store.access === 'public' ? (
                        <a href={f.url} target="_blank" rel="noreferrer" className="truncate underline-offset-4 hover:underline">
                          {baseName(f.pathname)}
                        </a>
                      ) : (
                        <span className="truncate">{baseName(f.pathname)}</span>
                      )}
                    </span>
                  </td>
                  <td className="tnum px-3 py-2.5 whitespace-nowrap text-muted-foreground">{bytes(f.size)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{ago(Date.parse(f.uploadedAt), now, i18n.language)}</td>
                  <td className="py-2.5 pr-5 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="size-7" aria-label={t('storage.fileMore', { name: f.pathname })}>
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => void copyText(f.url, t, () => toast.success(t('storage.urlCopied')))}>{t('storage.copyUrl')}</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => void copyText(f.pathname, t, () => toast.success(t('storage.pathnameCopied')))}>{t('storage.copyPathname')}</DropdownMenuItem>
                        {store.access === 'public' && (
                          <DropdownMenuItem asChild>
                            <a href={f.downloadUrl}>{t('storage.download')}</a>
                          </DropdownMenuItem>
                        )}
                        {may && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting([f.url])}>
                              {t('storage.delete')}
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages.hasNextPage && (
            <div className="border-t px-5 py-3">
              <Button size="sm" variant="outline" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
                {pages.isFetchingNextPage ? t('storage.loading') : t('common.more')}
              </Button>
            </div>
          )}
        </div>
      )}
      {deleting && (
        <ConfirmDialog
          title={t('storage.filesDeleteCount', { count: deleting.length })}
          description={t('storage.fileDeleteHint')}
          label={t('storage.delete')}
          busy={t('storage.deleting')}
          destructive
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
    </Panel>
  )
}

function Projects({ store, may, now, onConnect }: { store: FilesDetail; may: boolean; now: number; onConnect: () => void }) {
  const { t, i18n } = useTranslation()
  const [leaving, setLeaving] = useState<string | null>(null)
  const client = useQueryClient()
  const disconnect = async (project: string) => {
    try {
      await askFiles({ op: 'disconnect', id: store.id, project })
      await Promise.all([client.invalidateQueries({ queryKey: ['files'] }), client.invalidateQueries({ queryKey: ['env'] })])
      toast.success(t('storage.disconnectedNamed', { name: project }), { description: t('storage.redeployWithoutEnv') })
    } catch (e) {
      failed(t('storage.notDisconnected'), e, i18n.language)
      return false
    }
  }
  return (
    <Panel>
      <PanelHeader
        title={t('nav.projects')}
        description={t('storage.filesProjectsHint')}
        actions={
          may && (
            <Button size="sm" variant="outline" onClick={onConnect}>
              <Plus />
              {t('storage.connectProject')}
            </Button>
          )
        }
      />
      {store.projects.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">{t('storage.emptyProjects')}</p>
      ) : (
        <ul>
          {store.projects.map((c) => (
            <li key={c.project} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-5 py-3 text-sm last:border-0">
              <Link to="/projects/$project" params={{ project: c.project }} className="font-medium underline-offset-4 hover:underline">
                <ProjectName id={c.project} />
              </Link>
              <span className="min-w-0 font-mono text-xs break-all text-muted-foreground">{c.env}</span>
              <span className="ml-auto flex items-center gap-2">
                <span className="text-xs text-subtle">{ago(Date.parse(c.at), now, i18n.language)}</span>
                {may && (
                  <Button size="sm" variant="ghost" onClick={() => setLeaving(c.project)}>
                    {t('storage.disconnect')}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {leaving && (
        <ConfirmDialog
          title={t('storage.disconnectNamed', { name: leaving })}
          description={t('storage.filesDisconnectHint')}
          label={t('storage.disconnect')}
          busy={t('storage.disconnecting')}
          destructive
          onConfirm={() => disconnect(leaving)}
          onClose={() => setLeaving(null)}
        />
      )}
    </Panel>
  )
}

function ConnectDialog({ store, onClose }: { store: FilesDetail; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { data: projects } = useQuery(q.projectNames())
  const title = useProjectTitles()
  const [project, setProject] = useState('')
  const [prefix, setPrefix] = useState(DEFAULT_PREFIX)
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const open = (projects ?? []).filter((p) => !store.projects.some((c) => c.project === p.name))
  const prefixOk = /^[A-Z][A-Z0-9_]{0,63}$/.test(prefix)
  const connect = async () => {
    setBusy(true)
    try {
      const done = await askFiles<FilesConnected>({ op: 'connect', id: store.id, project, ...(prefix !== DEFAULT_PREFIX ? { prefix } : {}) })
      await Promise.all([client.invalidateQueries({ queryKey: ['files'] }), client.invalidateQueries({ queryKey: ['env'] })])
      toast.success(t('storage.connectedNamed', { name: title(project) }), { description: t('storage.filesConnectedEnv', { env: done.env }) })
      onClose()
    } catch (e) {
      failed(t('storage.notConnected'), e, i18n.language)
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('storage.connectProject')}</DialogTitle>
          <DialogDescription>{t('storage.filesConnectHint')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel>{t('storage.project')}</FieldLabel>
            <Select value={project} onValueChange={setProject}>
              <SelectTrigger>
                <SelectValue placeholder={t('storage.chooseProject')} />
              </SelectTrigger>
              <SelectContent>
                {open.map((p) => (
                  <SelectItem key={p.name} value={p.name}>
                    {title(p.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="files-prefix">{t('storage.envPrefix')}</FieldLabel>
            <Input id="files-prefix" value={prefix} className="font-mono" onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
            <FieldDescription className="font-mono">{prefixOk ? `${prefix}_READ_WRITE_TOKEN` : t('storage.envPrefixCharacters')}</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('storage.cancel')}
          </Button>
          <Button disabled={busy || !project || !prefixOk} onClick={() => void connect()}>
            {busy ? t('storage.connecting') : t('storage.connect')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Tokens({ store, may, now }: { store: FilesDetail; may: boolean; now: number }) {
  const { t, i18n } = useTranslation()
  const [label, setLabel] = useState<string | null>(null)
  const [made, setMade] = useState<FilesTokenMade | null>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const client = useQueryClient()
  const own = new Set(store.projects.map((c) => c.project))
  const create = async () => {
    setBusy(true)
    try {
      const t = await askFiles<FilesTokenMade>({ op: 'token_create', id: store.id, ...(label?.trim() ? { label: label.trim() } : {}) })
      await client.invalidateQueries({ queryKey: ['files'] })
      setLabel(null)
      setMade(t)
    } catch (e) {
      failed(t('storage.noTokenMade'), e, i18n.language)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (token: string) => {
    try {
      await askFiles({ op: 'token_delete', id: store.id, token })
      await client.invalidateQueries({ queryKey: ['files'] })
      toast.success(t('storage.tokenDeleted'))
    } catch (e) {
      failed(t('storage.notDeleted'), e, i18n.language)
      return false
    }
  }
  const env = made ? `BLOB_READ_WRITE_TOKEN=${made.token}\nVERCEL_BLOB_API_URL=${made.apiUrl}` : ''
  return (
    <Panel>
      <PanelHeader
        title={t('storage.tokens')}
        description={t('storage.filesTokensHint')}
        actions={
          may && (
            <Button size="sm" variant="outline" onClick={() => setLabel('')}>
              <Plus />
              {t('storage.createToken')}
            </Button>
          )
        }
      />
      {store.tokens.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">{t('storage.noTokens')}</p>
      ) : (
        <ul>
          {store.tokens.map((token) => {
            const project = token.label.startsWith('Project ') && own.has(token.label.slice(8))
            return (
              <li key={token.id} className="flex items-center gap-3 border-b px-5 py-3 text-sm last:border-0">
                <span className="font-medium">{token.label}</span>
                <span className="font-mono text-xs text-muted-foreground">••••{token.ends}</span>
                <span className="ml-auto text-xs text-subtle">{ago(Date.parse(token.createdAt), now, i18n.language)}</span>
                {may && !project && (
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(token.id)}>
                    {t('storage.delete')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {label !== null && (
        <Dialog open onOpenChange={(o) => !o && !busy && setLabel(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t('storage.createToken')}</DialogTitle>
              <DialogDescription>{t('storage.filesTokenCreateHint')}</DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="files-label">{t('storage.label')}</FieldLabel>
              <Input id="files-label" value={label} autoFocus placeholder={t('storage.localDevelopment')} maxLength={100} onChange={(e) => setLabel(e.target.value)} />
            </Field>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setLabel(null)}>
                {t('storage.cancel')}
              </Button>
              <Button disabled={busy} onClick={() => void create()}>
                {busy ? t('storage.creating') : t('storage.create')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {made && (
        <Dialog open onOpenChange={(o) => !o && setMade(null)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{t('storage.token')}</DialogTitle>
              <DialogDescription>{t('storage.filesCopyTokenHint')}</DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 items-start gap-2 rounded-lg bg-muted px-3 py-2">
              <code className="min-w-0 flex-1 font-mono text-xs break-all whitespace-pre-wrap">{env}</code>
              <Copyable text={env} display="" />
            </div>
            <DialogFooter>
              <Button onClick={() => setMade(null)}>{t('storage.done')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {removing && (
        <ConfirmDialog
          title={t('storage.deleteToken')}
          description={t('storage.filesTokenDeleteHint')}
          label={t('storage.delete')}
          busy={t('storage.deleting')}
          destructive
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </Panel>
  )
}

function RenameDialog({ store, onClose }: { store: FilesDetail; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [name, setName] = useState(store.name)
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const ok = NAME.test(name) && name !== store.name
  const save = async () => {
    setBusy(true)
    try {
      await askFiles({ op: 'rename', id: store.id, name })
      await client.invalidateQueries({ queryKey: ['files'] })
      onClose()
    } catch (e) {
      failed(t('storage.notRenamed'), e, i18n.language)
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('storage.renameStore')}</DialogTitle>
          <DialogDescription>{t('storage.filesRenameHint')}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="files-rename">{t('common.name')}</FieldLabel>
          <Input id="files-rename" value={name} autoFocus onChange={(e) => setName(e.target.value.toLowerCase())} />
        </Field>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('storage.cancel')}
          </Button>
          <Button disabled={busy || !ok} onClick={() => void save()}>
            {busy ? t('storage.saving') : t('storage.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
