import { copyText } from '#/lib/clipboard'
import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
/*
 * A project's bulk redirects: a list of source → destination, up to a million,
 * looked up by exact path before anything else the project does. Added one at
 * a time or imported from a file (CSV, JSON or JSONL); every change is staged
 * until it's published (staged.tsx).
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { keepPreviousData, useInfiniteQuery, useSuspenseQuery } from '#/lib/react-query'
import { useHydrated } from '@tanstack/react-router'
import { ArrowRight, CornerDownRight, Download, Ellipsis, FileUp, Loader2, Plus, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { askRouting, q } from '#/lib/api'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'
import { type BulkRedirect, type RedirectTest, REDIRECT_STATUSES, type Staged } from '#/lib/routing'
import { bytes } from '#/lib/format'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Label } from '#/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Switch } from '#/components/ui/switch'
import { Bone } from './skeletons'
import { LoadMore, Tag } from './common'
import { TabHeader } from './routing-section'
import { redirectStatusLabel, versionViewHint, ConfirmDialog, HistoryPanel, StagedBar, TestBox, VersionSwitch, type View, counted, failed, useRoutingChange, viewParam } from './staged'

/** What one call carries; a bigger file goes through the CLI. */
const MAX_FILE = 5 * 1024 * 1024


export const REDIRECTS_DESCRIPTION = "Send old addresses to new ones, up to a million of them, before anything else in the project runs. Changes are staged until you publish them."

export function RedirectsView({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const { data: versions } = useSuspenseQuery(q.routingVersions(project, 'redirects'))
  const role = useRole()
  const may = changesProjects(role)
  const why = membersOnly(role, t('routing.changeRedirects'), t)
  const [view, setView] = useState<View>(null)
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<'add' | 'import' | null>(null)
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 250)
    return () => clearTimeout(t)
  }, [text])

  const list = useInfiniteQuery({ ...q.redirects(project, viewParam(view), query), placeholderData: keepPreviousData })
  // The list streams behind the page, so the browser can have it before it hydrates what the
  // server drew without it: shown from hydration on.
  const hydrated = useHydrated()
  const data = hydrated ? list.data : undefined
  const first = data?.pages[0]
  const rows = useMemo(() => data?.pages.flatMap((p) => p.redirects) ?? [], [data])
  const total = first?.total ?? 0
  // Changes go to the staged version, else the live one: only that one's list offers them.
  const editable = !first || first.version == null || first.version === (first.staging ?? first.live)
  const empty = !versions.live && !versions.staging

  const download = async () => {
    setExporting(true)
    try {
      const r = await askRouting<{ csv?: string }>(project, 'redirects', { op: 'export', version: viewParam(view) })
      const blob = new Blob([r.csv ?? ''], { type: 'text/csv' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'redirects.csv'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      failed(t('routing.exportFailed'), e, i18n.language)
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <TabHeader
        description={t('routing.redirectIntro')}
        actions={
          <>
            <Button variant="outline" onClick={download} disabled={exporting || (!total && !query)}>
              {exporting ? <Loader2 className="animate-spin" /> : <Download />}
              {t('routing.exportCsv')}
            </Button>
            {may && (
              <>
                <Button variant="outline" onClick={() => setDialog('import')}>
                  <FileUp />
                  {t('routing.import')}
                </Button>
                <Button onClick={() => setDialog('add')}>
                  <Plus />
                  {t('routing.addRedirect')}
                </Button>
              </>
            )}
          </>
        }
      />

      <StagedBar project={project} set="redirects" versions={versions} may={may} why={why} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <InputGroup className="min-w-[220px] flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput value={text} onChange={(e) => setText(e.target.value)} placeholder={t('routing.searchRedirectsPlaceholder')} aria-label={t('routing.searchRedirects')} />
          {hydrated && list.isFetching && !list.isFetchingNextPage && (
            <InputGroupAddon align="inline-end">
              <Loader2 className="animate-spin" />
            </InputGroupAddon>
          )}
        </InputGroup>
        <VersionSwitch set="redirects" versions={versions} view={view} onView={setView} />
      </div>

      {hydrated && list.isError ? (
        <div className="rounded-2xl border border-dashed border-input px-4 py-10 text-center text-sm text-error">{localizeError((list.error as Error).message, i18n.language)}</div>
      ) : !data ? (
        <ListSkeleton />
      ) : empty && !rows.length ? (
        <EmptyRedirects may={may} why={why} onAdd={() => setDialog('add')} onImport={() => setDialog('import')} />
      ) : (
        <RedirectTable
          project={project}
          rows={rows}
          total={total}
          query={query}
          may={may && editable}
          readOnlyNote={editable ? null : versionViewHint(view, t)}
          onMore={() => list.fetchNextPage()}
          loadingMore={list.isFetchingNextPage}
        />
      )}

      <div className="mt-8 grid items-start gap-6 lg:grid-cols-2">
        <RedirectTester project={project} view={view} />
        <HistoryPanel project={project} set="redirects" versions={versions} may={may} view={view} onView={setView} />
      </div>

      {dialog === 'add' && <RedirectDialog project={project} onClose={() => setDialog(null)} onSaved={() => setView(null)} />}
      {dialog === 'import' && <ImportDialog project={project} hasAny={!empty} onClose={() => setDialog(null)} onSaved={() => setView(null)} />}
    </>
  )
}

function ListSkeleton() {
  const { t } = useTranslation()
  return (
    <div className="overflow-hidden rounded-2xl bg-card shadow-card" aria-busy="true" aria-label={t('routing.loading')}>
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b px-5 py-3.5 last:border-0">
          <Bone className={i % 2 ? 'w-1/4' : 'w-1/3'} />
          <Bone className={i % 2 ? 'w-1/3' : 'w-1/4'} />
          <Bone className="ml-auto w-12" />
        </div>
      ))}
    </div>
  )
}

function EmptyRedirects({ may, why, onAdd, onImport }: { may: boolean; why: string; onAdd: () => void; onImport: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-input px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-signal-soft text-signal-ink">
        <CornerDownRight className="size-5" />
      </span>
      <p className="mt-4 text-base font-semibold">{t('routing.noRedirects')}</p>
      <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
        <Trans i18nKey="routing.redirectEmptyHint" components={{ source: <code className="font-mono" />, destination: <code className="font-mono" />, status: <code className="font-mono" /> }} />
          </p>
      {may ? (
        <div className="mt-5 flex gap-2">
          <Button variant="outline" onClick={onImport}>
            <FileUp />
            {t('routing.importFile')}
          </Button>
          <Button variant="outline" onClick={onAdd}>
            <Plus />
            {t('routing.addRedirect')}
          </Button>
        </div>
      ) : (
        <p className="mt-4 max-w-md text-xs text-muted-foreground">{why}</p>
      )}
    </div>
  )
}

function RedirectTable({
  project,
  rows,
  total,
  query,
  may,
  readOnlyNote,
  onMore,
  loadingMore,
}: {
  project: string
  rows: BulkRedirect[]
  total: number
  query: string
  may: boolean
  readOnlyNote: string | null
  onMore: () => void
  loadingMore: boolean
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<BulkRedirect | null>(null)
  const [removing, setRemoving] = useState<string[] | null>(null)
  const change = useRoutingChange(project, 'redirects')
  const all = rows.length > 0 && rows.every((r) => selected.has(r.source))
  const some = rows.some((r) => selected.has(r.source))
  const toggle = (source: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s)
      if (on) next.add(source)
      else next.delete(source)
      return next
    })

  return (
    <>
      {(readOnlyNote || (may && selected.size > 0)) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{readOnlyNote ?? t('routing.selected', { count: selected.size })}</span>
          {may && selected.size > 0 && (
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                {t('routing.clear')}
              </Button>
              <Button variant="outline" size="sm" className="text-error" onClick={() => setRemoving([...selected])}>
                <Trash2 />
                {t('routing.removeSelected', { count: selected.size })}
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="scroll-thin overflow-x-auto rounded-2xl bg-card shadow-card">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              {may && (
                <th className="w-10 py-2.5 pl-5">
                  <Checkbox
                    checked={all ? true : some ? 'indeterminate' : false}
                    onCheckedChange={(on) => setSelected(on ? new Set(rows.map((r) => r.source)) : new Set())}
                    aria-label={t('routing.selectAllShown')}
                  />
                </th>
              )}
              <th className={cn('py-2.5 pr-3 font-medium', may ? 'pl-2' : 'pl-5')}>{t('routing.source')}</th>
              <th className="px-3 py-2.5 font-medium">{t('routing.destination')}</th>
              <th className="px-3 py-2.5 font-medium">{t('routing.status')}</th>
              <th className="px-3 py-2.5 font-medium">{t('routing.matching')}</th>
              <th className="w-12 px-2 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.source}\u0000${r.caseSensitive ? 1 : 0}`} className={cn('border-b last:border-0 hover:bg-muted/60', selected.has(r.source) && 'bg-signal-soft/50')}>
                {may && (
                  <td className="py-2.5 pl-5">
                    <Checkbox checked={selected.has(r.source)} onCheckedChange={(on) => toggle(r.source, !!on)} aria-label={t('routing.selectItem', { name: r.source })} />
                  </td>
                )}
                <td className={cn('max-w-[320px] py-2.5 pr-3', may ? 'pl-2' : 'pl-5')}>
                  <span className="block truncate font-mono text-xs" title={r.source}>
                    {r.source}
                  </span>
                </td>
                <td className="max-w-[360px] px-3 py-2.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <ArrowRight className="size-3.5 shrink-0 text-subtle" />
                    <span className="truncate font-mono text-xs" title={r.destination}>
                      {r.destination}
                    </span>
                  </span>
                </td>
                <td className="px-3 py-2.5">
                  <Tag tone={r.statusCode === 301 || r.statusCode === 308 ? 'signal' : 'plain'} title={redirectStatusLabel(r.statusCode, t)}>
                    <span className="tnum">{r.statusCode}</span>
                    {r.statusCode === 301 || r.statusCode === 308 ? t('routing.permanent') : t('routing.temporary')}
                  </Tag>
                </td>
                <td className="px-3 py-2.5 text-xs text-muted-foreground">
                  {[r.caseSensitive ? t('routing.caseSensitive') : null, r.preserveQueryParams ? t('routing.keepsQuery') : null].filter(Boolean).join(' · ') || '—'}
                </td>
                <td className="px-2 py-2.5">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t('routing.itemActions', { name: r.source })}>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      {may && <DropdownMenuItem onSelect={() => setEditing(r)}>{t('routing.edit')}</DropdownMenuItem>}
                      <DropdownMenuItem onSelect={() => copyText(r.source, t)}>{t('routing.copySource')}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => copyText(r.destination, t)}>{t('routing.copyDestination')}</DropdownMenuItem>
                      {may && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onSelect={() => setRemoving([r.source])}>
                            {t('routing.remove')}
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
        {rows.length === 0 && <p className="px-4 py-12 text-center text-sm text-muted-foreground">{query ? t('routing.noMatchingRedirect', { query }) : t('routing.noRedirectsVersion')}</p>}
      </div>
      {loadingMore ? (
        <div className="mt-4 flex justify-center">
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <LoadMore shown={rows.length} total={total} onMore={onMore} className="mt-4" />
      )}
      {editing && <RedirectDialog project={project} redirect={editing} onClose={() => setEditing(null)} />}
      {removing && (
        <ConfirmDialog
          title={removing.length === 1 ? t('routing.removeOneRedirect') : t('routing.removeRedirectCount', { count: removing.length })}
          description={
            removing.length === 1 ? (
              <>
                <Trans i18nKey="routing.removeSingleHint" components={{ source: <span className="font-mono text-xs" /> }} values={{ source: removing[0] }} />
              </>
            ) : (
              t('routing.removeRedirectsHint')
            )
          }
          label={t('routing.remove')}
          busy={t('routing.removing')}
          destructive
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            const r = await change<Staged>({ op: 'remove', sources: removing }, removing.length === 1 ? t('routing.removeRedirectFailed') : t('routing.removeRedirectsFailed'))
            if (!r) return false
            setSelected(new Set())
            toast.success(removing.length === 1 ? t('routing.redirectRemoved') : t('routing.redirectsRemoved', { count: removing.length }), { description: t('routing.publishToApply') })
          }}
        />
      )}
    </>
  )
}

function RedirectDialog({ project, redirect, onClose, onSaved }: { project: string; redirect?: BulkRedirect; onClose: () => void; onSaved?: () => void }) {
  const { t } = useTranslation()
  const [source, setSource] = useState(redirect?.source ?? '')
  const [destination, setDestination] = useState(redirect?.destination ?? '')
  const [status, setStatus] = useState(String(redirect?.statusCode ?? 307))
  const [caseSensitive, setCaseSensitive] = useState(!!redirect?.caseSensitive)
  const [preserve, setPreserve] = useState(!!redirect?.preserveQueryParams)
  const change = useRoutingChange(project, 'redirects')
  const s = source.trim()
  const d = destination.trim()
  const problem = !s
    ? null
    : !(s.startsWith('/') || /^https?:\/\/[^/]/i.test(s))
      ? t('routing.sourceValidation')
      : d && !(d.startsWith('/') || /^https?:\/\//i.test(d))
        ? t('routing.destinationValidation')
        : /\s/.test(d)
          ? t('routing.destinationSpaces')
          : null
  return (
    <ConfirmDialog
      title={redirect ? t('routing.editRedirect') : t('routing.addRedirectTitle')}
      description={redirect ? t('routing.redirectStagedHint') : t('routing.redirectReplaceHint')}
      label={redirect ? t('routing.save') : t('routing.addRedirect')}
      busy={t('routing.saving')}
      disabled={!s || !d || !!problem}
      onClose={onClose}
      onConfirm={async () => {
        const r = await change<Staged>(
          { op: 'add', redirects: [{ source: s, destination: d, statusCode: Number(status), caseSensitive, preserveQueryParams: preserve }] },
          t('routing.redirectSaveFailed'),
        )
        if (!r) return false
        onSaved?.()
        toast.success(redirect ? t('routing.redirectSaved') : t('routing.redirectAdded'), { description: t('routing.publishToApply') })
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="redirect-source">{t('routing.source')}</FieldLabel>
          <Input
            id="redirect-source"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="/old-page"
            className="font-mono text-xs md:text-xs"
            readOnly={!!redirect}
            autoFocus={!redirect}
            spellCheck={false}
            aria-invalid={!!problem && !s.startsWith('/')}
          />
          <FieldDescription className="text-xs">
            {redirect ? t('routing.redirectChangeSource') : t('routing.redirectSourceHint')}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="redirect-destination">{t('routing.destination')}</FieldLabel>
          <Input
            id="redirect-destination"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder={t('routing.redirectDestinationPlaceholder')}
            className="font-mono text-xs md:text-xs"
            autoFocus={!!redirect}
            spellCheck={false}
          />
        </Field>
        <Field>
          <FieldLabel>{t('routing.statusCode')}</FieldLabel>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REDIRECT_STATUSES.map((c) => (
                <SelectItem key={c} value={String(c)}>
                  {redirectStatusLabel(c, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="grid gap-3 rounded-xl border bg-muted/40 p-3">
          <label className="flex items-start justify-between gap-4 text-sm">
            <span>
              <span className="font-medium">{t('routing.caseSensitive')}</span>
              <span className="block text-xs text-muted-foreground">{t('routing.caseSensitiveHint')}</span>
            </span>
            <Switch checked={caseSensitive} onCheckedChange={setCaseSensitive} />
          </label>
          <label className="flex items-start justify-between gap-4 text-sm">
            <span>
              <span className="font-medium">{t('routing.preserveQuery')}</span>
              <span className="block text-xs text-muted-foreground">{t('routing.preserveQueryHint')}</span>
            </span>
            <Switch checked={preserve} onCheckedChange={setPreserve} />
          </label>
        </div>
        {problem && <p className="text-xs text-error">{problem}</p>}
      </FieldGroup>
    </ConfirmDialog>
  )
}

function ImportDialog({ project, hasAny, onClose, onSaved }: { project: string; hasAny: boolean; onClose: () => void; onSaved: () => void }) {
  const { t, i18n } = useTranslation()
  const [file, setFile] = useState<File | null>(null)
  const [replace, setReplace] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const change = useRoutingChange(project, 'redirects')
  const kind = file && /\.(csv|json|jsonl)$/i.test(file.name)
  const tooBig = !!file && file.size > MAX_FILE
  return (
    <ConfirmDialog
      title={t('routing.importRedirects')}
      description={t('routing.importRedirectsHint')}
      label={t('routing.import')}
      busy={t('routing.importing')}
      disabled={!file || !kind || tooBig}
      onClose={onClose}
      onConfirm={async () => {
        if (!file) return false
        const r = await change<Staged>({ op: 'import', name: file.name, text: await file.text(), replace }, t('routing.importFailed', { name: file.name }))
        if (!r) return false
        onSaved()
        toast.success(t('routing.imported', { name: file.name }), { description: t('routing.importStaged', { items: counted('redirects', r.count ?? 0, t, i18n.language) }) })
      }}
    >
      <div className="grid gap-4">
        <button
          type="button"
          onClick={() => picker.current?.click()}
          className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-input bg-muted/40 px-4 py-7 text-center transition-colors hover:bg-muted/70"
        >
          <FileUp className="size-5 text-muted-foreground" />
          {file ? (
            <>
              <span className="font-mono text-xs font-semibold">{file.name}</span>
              <span className="text-xs text-muted-foreground">{t('routing.importChooseAnother', { size: bytes(file.size) })}</span>
            </>
          ) : (
            <>
              <span className="text-sm font-medium">{t('routing.chooseFile')}</span>
              <span className="text-xs text-muted-foreground">{t('routing.importSize', { limit: bytes(MAX_FILE) })}</span>
            </>
          )}
        </button>
        <input
          ref={picker}
          type="file"
          accept=".csv,.json,.jsonl,text/csv,application/json"
          className="hidden"
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null)
            e.target.value = ''
          }}
        />
        {file && !kind && <p className="text-xs text-error">{t('routing.invalidImportType')}</p>}
        {tooBig && (
          <p className="text-xs text-error">
            <Trans i18nKey="routing.importLarge" components={{ command: <span className="font-mono" /> }} values={{ command: `forkrail redirects import ${file?.name}` }} />
          </p>
        )}
        <div className="rounded-xl border bg-card p-3 text-xs text-muted-foreground">
          <p className="mb-1.5 font-medium text-foreground">{t('routing.columns')}</p>
          <p>
            <Trans i18nKey="routing.importColumns" components={{ code: <code className="font-mono" /> }} />
          </p>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-muted/60 px-2.5 py-2 font-mono text-2xs leading-relaxed text-foreground">
            {'source,destination,statusCode\n/old-blog/hello,/blog/hello,308\n/sale,https://shop.example.com/,307'}
          </pre>
        </div>
        {hasAny && (
          <div className="flex items-start justify-between gap-4">
            <Label htmlFor="import-replace" className="flex-col items-start gap-0.5">
              <span>{t('routing.replaceRedirects')}</span>
              <span className="text-xs font-normal text-muted-foreground">{t('routing.replaceRedirectsHint')}</span>
            </Label>
            <Switch id="import-replace" checked={replace} onCheckedChange={setReplace} />
          </div>
        )}
      </div>
    </ConfirmDialog>
  )
}

function RedirectTester({ project, view }: { project: string; view: View }) {
  const { t, i18n } = useTranslation()
  const [url, setUrl] = useState('')
  const [result, setResult] = useState<RedirectTest | null>(null)
  const [working, setWorking] = useState(false)
  const run = async () => {
    setWorking(true)
    try {
      const r = await askRouting<RedirectTest>(project, 'redirects', { op: 'test', url: url.trim(), version: viewParam(view) })
      setResult({ ...r, url: r.url || url.trim(), redirect: r.redirect ?? null })
    } catch (e) {
      failed(t('routing.testFailed'), e, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <TestBox
      title={t('routing.testUrl')}
      description={t(view === 'live' ? 'routing.testRedirectLive' : view && view !== 'staging' ? 'routing.testRedirectOlder' : 'routing.testRedirectShown')}
      result={
        result && (
          <div className="min-w-0 text-sm">
            {result.redirect ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Tag tone="signal">
                  <span className="tnum">{result.redirect.status}</span>
                  {t('routing.redirect')}
                </Tag>
                <span className="flex min-w-0 items-center gap-2">
                  <ArrowRight className="size-3.5 shrink-0 text-subtle" />
                  <span className="truncate font-mono text-xs" title={result.redirect.location}>
                    {result.redirect.location}
                  </span>
                </span>
              </div>
            ) : (
              <p className="text-muted-foreground">
                <Trans i18nKey="routing.testNoRedirect" components={{ url: <span className="font-mono text-xs text-foreground" /> }} values={{ url: result.url }} />
              </p>
            )}
          </div>
        )
      }
    >
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (url.trim()) void run()
        }}
      >
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="/old-page?ref=mail" className="font-mono text-xs md:text-xs" aria-label={t('routing.urlToTest')} spellCheck={false} />
        <Button type="submit" variant="outline" disabled={!url.trim() || working}>
          {working ? <Loader2 className="animate-spin" /> : null}
          {t('routing.test')}
        </Button>
      </form>
    </TestBox>
  )
}
