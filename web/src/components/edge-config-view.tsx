import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
/*
 * Storage → Edge Config: making a store, and one store's items, the projects
 * that read it, its read tokens and its versions (`lib/edge-config.ts`). The
 * install's stores are listed with its others (storage-view.tsx). Apps read a
 * store with Vercel's own SDKs.
 */

import { useMemo, useState } from 'react'
import { Link, useHydrated, useNavigate } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { useQuery } from '#/lib/react-query'
import { Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'

import { Copyable, Meter, PageHeader, Panel, PanelHeader, Tag } from '#/components/common'
import { CodeTabs, Detail, Step, StoreIcon, StoreStatus, StoreTabs } from '#/components/storage-ui'
import { ProjectName, useProjectTitles } from '#/components/project-name'
import { ConfirmDialog } from '#/components/staged'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Textarea } from '#/components/ui/textarea'
import { askEdgeConfig, q } from '#/lib/api'
import { type EdgeConfigConnected, type EdgeConfigDetail, type EdgeConfigStore, type EdgeConfigTokenMade, type Items, MAX_BYTES, MAX_PER_PROJECT, checkItems, sizeOf } from '#/lib/edge-config'
import { ago, bytes, num, useNow } from '#/lib/format'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'

/** How an app reads `key`, with Vercel's SDK. */
const snippet = (key: string) => `import { get } from '@vercel/edge-config'

const ${/^[A-Za-z_$][\w$]*$/.test(key) ? key : 'value'} = await get('${key}')`

/** Items typed as JSON: the items, or why they aren't. */
function parse(text: string, t: TFunction, language: string): { items: Items } | { error: string } {
  if (!text.trim()) return { items: {} }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch (e) {
    return { error: t('storage.notJson', { error: (e as Error).message }) }
  }
  try {
    return { items: checkItems(v) }
  } catch (e) {
    return { error: localizeError((e as Error).message, language) }
  }
}

export function CreateDialog({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [name, setName] = useState('')
  const [text, setText] = useState('{\n  "greeting": "hello"\n}')
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const navigate = useNavigate()
  const parsed = parse(text, t, i18n.language)
  const nameOk = /^[a-z0-9_-]{1,64}$/.test(name)
  const create = async () => {
    if (!nameOk || 'error' in parsed) return
    setBusy(true)
    try {
      const made = await askEdgeConfig<EdgeConfigStore>({ op: 'create', name, items: parsed.items })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      toast.success(t('storage.createdNamed', { name: made.name }))
      onClose()
      void navigate({ to: '/storage/edge-config/$store', params: { store: made.id } })
    } catch (e) {
      toast.error(t('storage.notCreated'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('storage.edgeCreate')}</DialogTitle>
          <DialogDescription>{t('storage.edgeCreateHint')}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="ec-name">{t('common.name')}</FieldLabel>
            <Input id="ec-name" value={name} autoFocus placeholder="feature-flags" onChange={(e) => setName(e.target.value.toLowerCase())} />
            <FieldDescription>{t('storage.nameCharacters')}</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="ec-items">{t('storage.items')}</FieldLabel>
            <Textarea id="ec-items" value={text} rows={7} spellCheck={false} className="font-mono text-xs" onChange={(e) => setText(e.target.value)} />
            {'error' in parsed && <FieldDescription className="text-error">{parsed.error}</FieldDescription>}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('storage.cancel')}
          </Button>
          <Button disabled={busy || !nameOk || 'error' in parsed} onClick={() => void create()}>
            {busy ? t('storage.creating') : t('storage.create')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/* ── one store ───────────────────────────────────────────────── */

export const EDGE_CONFIG_TABS = ['items', 'quickstart', 'projects', 'tokens', 'backups', 'settings'] as const
export type EdgeConfigTab = (typeof EDGE_CONFIG_TABS)[number]

export function EdgeConfigPage({ id, tab: asked }: { id: string; tab?: EdgeConfigTab }) {
  const { t, i18n } = useTranslation()
  const { data: store } = useSuspenseQuery(q.edgeConfig(id))
  const now = useNow(store.now, 60_000)
  const role = useRole()
  const may = changesProjects(role)
  const [connecting, setConnecting] = useState(false)
  const navigate = useNavigate()
  // A store nothing reads yet opens on how to use it.
  const tab: EdgeConfigTab = asked ?? (store.projects.length === 0 && store.itemCount === 0 ? 'quickstart' : 'items')
  const go = (t: EdgeConfigTab) => void navigate({ to: '/storage/edge-config/$store', params: { store: id }, search: { tab: t }, replace: true })
  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <StoreIcon kind="edge-config" />
            {store.name}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2">
            <span>{t('storage.kindEdgeConfig')}</span>
            <span className="text-subtle">·</span>
            <Copyable text={id} />
          </span>
        }
        actions={
          <>
            <StoreStatus />
            {may && (
              <Button variant="outline" onClick={() => setConnecting(true)}>
                <Plus />
                {t('storage.connectProject')}
              </Button>
            )}
          </>
        }
      />
      {!may && role && <p className="-mt-4 mb-6 max-w-2xl text-xs text-muted-foreground">{membersOnly(role, t('storage.permissionModifyStore'), t)}</p>}
      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Panel className="px-5 py-4">
          <p className="text-xs font-medium text-muted-foreground">{t('storage.items')}</p>
          <p className="tnum mt-1 text-xl font-semibold">{num(store.itemCount)}</p>
        </Panel>
        <Panel className="px-5 py-4">
          <p className="text-xs font-medium text-muted-foreground">{t('storage.size')}</p>
          <p className="tnum mt-1 text-xl font-semibold">{bytes(store.sizeInBytes)}</p>
          <Meter className="mt-2" value={store.sizeInBytes} max={MAX_BYTES} tone={store.sizeInBytes > MAX_BYTES * 0.9 ? 'warning' : 'chart'} />
        </Panel>
        <Panel className="px-5 py-4">
          <p className="text-xs font-medium text-muted-foreground">{t('storage.edgeMonthlyChanges')}</p>
          <p className="tnum mt-1 text-xl font-semibold">{num(store.writesThisMonth)}</p>
        </Panel>
        <Panel className="px-5 py-4">
          <p className="text-xs font-medium text-muted-foreground">{t('storage.updated')}</p>
          <p className="mt-1 text-xl font-semibold">{ago(Date.parse(store.updatedAt), now, i18n.language)}</p>
        </Panel>
      </div>
      <StoreTabs
        value={tab}
        onChange={go}
        tabs={[
          { id: 'items', label: t('storage.items'), count: store.itemCount },
          { id: 'quickstart', label: t('storage.quickstart') },
          { id: 'projects', label: t('nav.projects'), count: store.projects.length },
          { id: 'tokens', label: t('storage.tokens'), count: store.tokens.length },
          { id: 'backups', label: t('nav.backups') },
          { id: 'settings', label: t('nav.settings') },
        ]}
      />
      {tab === 'items' && <ItemsEditor store={store} may={may} />}
      {tab === 'quickstart' && <Quickstart store={store} may={may} onConnect={() => setConnecting(true)} />}
      {tab === 'projects' && <Projects store={store} may={may} now={now} onConnect={() => setConnecting(true)} />}
      {tab === 'tokens' && <Tokens store={store} may={may} now={now} />}
      {tab === 'backups' && <Versions store={store} may={may} />}
      {tab === 'settings' && <Settings store={store} may={may} />}
      {connecting && <ConnectDialog store={store} onClose={() => setConnecting(false)} />}
    </>
  )
}

/** How to read the store: connect, install, code. */
function Quickstart({ store, may, onConnect }: { store: EdgeConfigDetail; may: boolean; onConnect: () => void }) {
  const { t, i18n } = useTranslation()
  const [made, setMade] = useState<EdgeConfigTokenMade | null>(null)
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const connected = store.projects.length > 0
  const key = Object.keys(store.items)[0] ?? 'greeting'
  const create = async () => {
    setBusy(true)
    try {
      setMade(await askEdgeConfig<EdgeConfigTokenMade>({ op: 'token_create', id: store.id, label: 'Local development' }))
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      toast.success(t('storage.tokenCreated'), { description: t('storage.copyTokenNow') })
    } catch (e) {
      toast.error(t('storage.noTokenMade'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  const tabs = [
    { id: 'ts', label: 'TypeScript', code: snippet(key) },
    { id: 'env', label: '.env.local', code: `EDGE_CONFIG=${made?.connectionString ?? '<connection string>'}` },
    { id: 'cli', label: 'CLI', code: `forkrail edge-config set ${store.name} ${key} '"hello"'\nforkrail edge-config pull ${store.name}` },
  ]
  const item = made && itemUrl(made.connectionString, key)
  if (item) tabs.push({ id: 'curl', label: 'cURL', code: `curl "${item}"` })
  return (
    <Panel className="px-5 py-6 sm:px-7">
      <ol>
        <Step n={1} title={t('storage.connectAProject')} done={connected}>
          {connected ? (
            <p className="text-sm text-muted-foreground">
              <Trans
                t={t}
                i18nKey="storage.edgeProjectsRead"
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
              { id: 'npm', label: 'npm', code: 'npm i @vercel/edge-config' },
              { id: 'pnpm', label: 'pnpm', code: 'pnpm add @vercel/edge-config' },
              { id: 'yarn', label: 'yarn', code: 'yarn add @vercel/edge-config' },
              { id: 'bun', label: 'bun', code: 'bun add @vercel/edge-config' },
            ]}
          />
        </Step>
        <Step n={3} title={t('storage.readIt')}>
          <CodeTabs key={made?.id ?? 'none'} secret={made?.token} tabs={tabs} />
          <p className="mt-3 text-xs text-muted-foreground">
            <Trans t={t} i18nKey={onServer ? "storage.edgeWorksWithApps" : "storage.edgeWorksWithFunctions"} components={{ code: <span className="font-mono" /> }} />
            {may && !made && (
              <>
                {' '}
                {t('storage.runningLocally')}
                <button type="button" disabled={busy} onClick={() => void create()} className="font-medium text-foreground underline underline-offset-4 disabled:opacity-60">
                  {busy ? t('storage.creating') : t('storage.createAToken')}
                </button>
              </>
            )}
          </p>
        </Step>
      </ol>
    </Panel>
  )
}

/** `https://host/<id>/item/<key>?token=…` from a connection string (`https://host/<id>?token=…`). */
function itemUrl(connection: string, key: string): string | null {
  try {
    const url = new URL(connection)
    url.pathname = `${url.pathname.replace(/\/$/, '')}/item/${encodeURIComponent(key)}`
    return url.toString()
  } catch {
    return null
  }
}

/** The store's name and id, and deleting it. */
function Settings({ store, may }: { store: EdgeConfigDetail; may: boolean }) {
  const { t, i18n } = useTranslation()
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const client = useQueryClient()
  const navigate = useNavigate()
  const remove = async () => {
    try {
      await askEdgeConfig({ op: 'delete', id: store.id })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      toast.success(t('storage.deletedNamed', { name: store.name }))
      void navigate({ to: '/storage' })
    } catch (e) {
      toast.error(t('storage.notDeleted'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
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
        <Detail label={t('storage.version')}>
          <Copyable text={store.digest} />
        </Detail>
        <Detail label={t('storage.limits')}>{t('storage.edgeLimits', { count: MAX_PER_PROJECT })}</Detail>
      </Panel>
      {may && (
        <Panel className="border-error/30">
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div>
              <p className="text-sm font-medium">{t('storage.deleteStore')}</p>
              <p className="text-xs text-muted-foreground">{t('storage.edgeDeleteHint')}</p>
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
              ? t('storage.edgeDeleteWithProjects', { projects: store.projects.map((c) => c.project).join(', ') })
              : t('storage.edgeDeleteConfirm')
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

function ItemsEditor({ store, may }: { store: EdgeConfigDetail; may: boolean }) {
  const { t, i18n } = useTranslation()
  const saved = useMemo(() => JSON.stringify(store.items, null, 2), [store.items])
  const [text, setText] = useState(saved)
  // The version the text was loaded from, and the text as loaded: a change saved is made on it.
  const [base, setBase] = useState({ digest: store.digest, text: saved })
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  // A new version came in (this one saved, or someone else's) while nothing was typed: show it.
  if (base.digest !== store.digest && !busy && text === base.text) {
    setBase({ digest: store.digest, text: saved })
    setText(saved)
  }
  const parsed = parse(text, t, i18n.language)
  const changed = text !== saved
  const size = 'items' in parsed ? sizeOf(parsed.items) : null
  const save = async () => {
    if (!('items' in parsed)) return
    setBusy(true)
    try {
      await askEdgeConfig({ op: 'replace', id: store.id, items: parsed.items, base: base.digest })
      setBase({ digest: base.digest, text })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      toast.success(t('storage.saved'), { description: t(onServer ? 'storage.edgeReadInApps' : 'storage.edgeReadInFunctions') })
    } catch (e) {
      toast.error(t('storage.notSaved'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Panel>
      <PanelHeader
        title={t('storage.items')}
        description={size !== null ? t('storage.edgeSizeLimit', { size: bytes(size) }) : undefined}
        actions={
          may && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={!changed || busy}
                onClick={() => {
                  setBase({ digest: store.digest, text: saved })
                  setText(saved)
                }}
              >
                {t('storage.reset')}
              </Button>
              <Button size="sm" disabled={!changed || busy || 'error' in parsed} onClick={() => void save()}>
                {busy ? t('storage.saving') : t('storage.save')}
              </Button>
            </>
          )
        }
      />
      <div className="p-5">
        <Textarea
          aria-label={t('storage.itemsJson')}
          value={text}
          readOnly={!may}
          spellCheck={false}
          rows={Math.min(24, Math.max(8, text.split('\n').length + 1))}
          className="font-mono text-xs"
          onChange={(e) => setText(e.target.value)}
        />
        {'error' in parsed && <p className="mt-2 text-xs text-error">{parsed.error}</p>}
      </div>
    </Panel>
  )
}

function Projects({ store, may, now, onConnect }: { store: EdgeConfigDetail; may: boolean; now: number; onConnect: () => void }) {
  const { t, i18n } = useTranslation()
  const [leaving, setLeaving] = useState<string | null>(null)
  const client = useQueryClient()
  const disconnect = async (project: string) => {
    try {
      await askEdgeConfig({ op: 'disconnect', id: store.id, project })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      toast.success(t('storage.disconnectedNamed', { name: project }), { description: t('storage.edgeRedeployWithoutEnv') })
    } catch (e) {
      toast.error(t('storage.notDisconnected'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      return false
    }
  }
  return (
    <Panel>
      <PanelHeader
        title={t('nav.projects')}
        description={t('storage.edgeProjectsHint')}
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
        <p className="px-5 py-4 text-sm text-muted-foreground">{t('storage.edgeNoProjects')}</p>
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
          description={t('storage.edgeDisconnectConfirm')}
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

function ConnectDialog({ store, onClose }: { store: EdgeConfigDetail; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { data: projects } = useQuery(q.projectNames())
  const { data: stores } = useQuery(q.edgeConfigs())
  const title = useProjectTitles()
  const [project, setProject] = useState('')
  const [env, setEnv] = useState('EDGE_CONFIG')
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const reads = (p: string) => (stores?.stores ?? []).filter((s) => s.projects.some((c) => c.project === p)).length
  const open = (projects ?? []).filter((p) => !store.projects.some((c) => c.project === p.name))
  const envOk = /^[A-Za-z_][A-Za-z0-9_]{0,255}$/.test(env)
  const connect = async () => {
    setBusy(true)
    try {
      const done = await askEdgeConfig<EdgeConfigConnected>({ op: 'connect', id: store.id, project, env })
      await Promise.all([client.invalidateQueries({ queryKey: ['edge-config'] }), client.invalidateQueries({ queryKey: ['env'] })])
      toast.success(t('storage.connectedNamed', { name: title(project) }), { description: t('storage.edgeConnectedEnv', { env: done.env }) })
      onClose()
    } catch (e) {
      toast.error(t('storage.notConnected'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('storage.connectProject')}</DialogTitle>
          <DialogDescription>{t('storage.edgeConnectHint')}</DialogDescription>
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
                  <SelectItem key={p.name} value={p.name} disabled={reads(p.name) >= MAX_PER_PROJECT}>
                    {title(p.name)}
                    {reads(p.name) >= MAX_PER_PROJECT ? t('storage.edgeProjectLimitReached', { count: MAX_PER_PROJECT }) : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="ec-env">{t('storage.envVar')}</FieldLabel>
            <Input id="ec-env" value={env} className="font-mono" onChange={(e) => setEnv(e.target.value)} />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('storage.cancel')}
          </Button>
          <Button disabled={busy || !project || !envOk} onClick={() => void connect()}>
            {busy ? t('storage.connecting') : t('storage.connect')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Tokens({ store, may, now }: { store: EdgeConfigDetail; may: boolean; now: number }) {
  const { t, i18n } = useTranslation()
  const [label, setLabel] = useState<string | null>(null)
  const [made, setMade] = useState<EdgeConfigTokenMade | null>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const client = useQueryClient()
  const own = new Set(store.projects.map((c) => c.project))
  const create = async () => {
    setBusy(true)
    try {
      const t = await askEdgeConfig<EdgeConfigTokenMade>({ op: 'token_create', id: store.id, ...(label?.trim() ? { label: label.trim() } : {}) })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      setLabel(null)
      setMade(t)
    } catch (e) {
      toast.error(t('storage.noTokenMade'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  const remove = async (token: string) => {
    try {
      await askEdgeConfig({ op: 'token_delete', id: store.id, token })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      toast.success(t('storage.tokenDeleted'))
    } catch (e) {
      toast.error(t('storage.notDeleted'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      return false
    }
  }
  return (
    <Panel>
      <PanelHeader
        title={t('storage.edgeReadTokens')}
        description={t(onServer ? 'storage.edgeTokensApps' : 'storage.edgeTokensFunctions')}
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
              <DialogTitle>{t('storage.edgeCreateReadToken')}</DialogTitle>
              <DialogDescription>{t('storage.edgeTokenCreateHint')}</DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="ec-label">{t('storage.label')}</FieldLabel>
              <Input id="ec-label" value={label} autoFocus placeholder={t('storage.localDevelopment')} maxLength={100} onChange={(e) => setLabel(e.target.value)} />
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
              <DialogTitle>{t('storage.connectionString')}</DialogTitle>
              <DialogDescription>{t('storage.edgeCopyTokenHint')}</DialogDescription>
            </DialogHeader>
            <div className="flex min-w-0 items-start gap-2 rounded-lg bg-muted px-3 py-2">
              <code className="min-w-0 flex-1 font-mono text-xs break-all">{made.connectionString}</code>
              <Copyable text={made.connectionString} display="" />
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
          description={t('storage.edgeTokenDeleteHint')}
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

function Versions({ store, may }: { store: EdgeConfigDetail; may: boolean }) {
  const { t, i18n } = useTranslation()
  // The loader's query streams behind the page: shown from hydration on, as the server drew it without.
  const hydrated = useHydrated()
  const loaded = useQuery(q.edgeConfigVersions(store.id)).data
  const data = hydrated ? loaded : undefined
  const versions = data?.versions
  const now = useNow(data?.now ?? 0, 60_000)
  const [restoring, setRestoring] = useState<string | null>(null)
  const client = useQueryClient()
  const restore = async (digest: string) => {
    try {
      await askEdgeConfig({ op: 'restore', id: store.id, digest })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      toast.success(t('storage.restored'), { description: t(onServer ? 'storage.edgeReadInApps' : 'storage.edgeReadInFunctions') })
    } catch (e) {
      toast.error(t('storage.notRestored'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      return false
    }
  }
  return (
    <Panel>
      <PanelHeader title={t('nav.backups')} description={t('storage.edgeBackupsHint')} />
      {!versions ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">{t('storage.loading')}</p>
      ) : versions.length === 0 ? (
        <p className="px-5 py-4 text-sm text-muted-foreground">{t('storage.noChanges')}</p>
      ) : (
        <ul>
          {versions.map((v) => (
            // A version whose items came back (a restore) has an older one's digest.
            <li key={`${v.at} ${v.digest}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-5 py-3 text-sm last:border-0 sm:flex-nowrap">
              <span className={cn('font-mono text-xs', v.live ? 'text-foreground' : 'text-muted-foreground')}>{v.digest.slice(0, 8)}</span>
              {v.live && <Tag tone="success">{t('storage.live')}</Tag>}
              <span className="min-w-0 truncate text-muted-foreground max-sm:order-1 max-sm:w-full">
                {v.note?.replace(/[0-9a-f]{32}/, (digest) => digest.slice(0, 8)) ?? t('storage.edgeChanged')}
                {v.by ? t('storage.byPerson', { name: v.by }) : ''}
              </span>
              <span className="tnum ml-auto text-xs text-subtle">
                {t('storage.itemCount', { count: v.items })} · {bytes(v.bytes)} · {ago(Date.parse(v.at), now, i18n.language)}
              </span>
              {may && !v.live && (
                <Button size="sm" variant="ghost" onClick={() => setRestoring(v.digest)}>
                  <RotateCcw />
                  {t('storage.restore')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {restoring && (
        <ConfirmDialog
          title={t('storage.edgeRestoreConfirm')}
          description={t('storage.edgeRestoreHint')}
          label={t('storage.restore')}
          busy={t('storage.restoring')}
          onConfirm={() => restore(restoring)}
          onClose={() => setRestoring(null)}
        />
      )}
    </Panel>
  )
}

function RenameDialog({ store, onClose }: { store: EdgeConfigDetail; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [name, setName] = useState(store.name)
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const ok = /^[a-z0-9_-]{1,64}$/.test(name) && name !== store.name
  const save = async () => {
    setBusy(true)
    try {
      await askEdgeConfig({ op: 'rename', id: store.id, name })
      await client.invalidateQueries({ queryKey: ['edge-config'] })
      onClose()
    } catch (e) {
      toast.error(t('storage.notRenamed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('storage.renameStore')}</DialogTitle>
          <DialogDescription>{t('storage.edgeRenameHint')}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="ec-rename">{t('common.name')}</FieldLabel>
          <Input id="ec-rename" value={name} autoFocus onChange={(e) => setName(e.target.value.toLowerCase())} />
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
