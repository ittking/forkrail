import { copyText } from '#/lib/clipboard'
import type { TFunction } from 'i18next'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { Ellipsis, FileUp, GitBranch, Loader2, Lock, Search } from 'lucide-react'
import { toast } from 'sonner'

import { q, removeEnvVar, setEnvVars } from '#/lib/api'
import { useRole } from '#/lib/roles'
import type { Deployment, EnvVar, Environment, SharedEnvVar } from '#/lib/data/types'
import { reservedEnv } from '#/lib/env-names'
import { ago, useNow } from '#/lib/format'
import { branchProblem } from '#/lib/git'
import { onServer } from '#/lib/place'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Textarea } from '#/components/ui/textarea'
import { openDeploymentAction } from './actions'
import { Copyable, PageHeader, Tag } from './common'
import { useProjectTitles } from './project-name'

type Target = Environment

/**
 * The environments a variable can be set for: production's and previews' are
 * what deployments run with; Development's are for running the app on your
 * machine (`forkrail env pull`), and only they can be read back.
 */
const TARGETS: { value: Target; label: string }[] = [
  { value: 'production', label: 'project.production' },
  { value: 'preview', label: 'project.preview' },
  { value: 'development', label: 'project.development' },
]

function envLabel(targets: Environment[], t: TFunction) {
  if (TARGETS.every((t) => targets.includes(t.value))) return t('project.envAll')
  if (targets.length === 2 && targets.includes('production') && targets.includes('preview')) return t('project.envProdPreview')
  return TARGETS.filter((t) => targets.includes(t.value))
    .map((target) => t(target.label))
    .join(', ')
}

const VALID_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

export function keyProblem(key: string, t?: TFunction) {
  if (!key) return null
  if (!VALID_KEY.test(key)) return t ? t('project.envInvalidKey') : 'Letters, digits and underscores, not starting with a digit.'
  if (reservedEnv(key)) return t ? t('project.envReservedKey') : 'Kept for the platform: AWS_LAMBDA_*, FORKRAIL_*, PATH, HOME, TZ and the like.'
  return null
}

export function EnvView({ project }: { project?: string }) {
  const { t } = useTranslation()
  const { data } = useSuspenseQuery(q.env(project))
  const now = useNow(data.now, 30_000)
  const [text, setText] = useState('')
  const [env, setEnv] = useState<'all' | Environment>('all')

  const filter = <T extends EnvVar>(rows: T[]) => {
    const needle = text.trim().toLowerCase()
    return rows.filter((v) => (env === 'all' || v.targets.includes(env)) && (!needle || v.key.toLowerCase().includes(needle)))
  }
  const own = filter(data.own)
  const shared = filter(data.shared)

  const body = (
    <>
      {project && <AddVariable project={project} />}

      <div className={cn('mb-3 flex flex-wrap items-center gap-2', project && 'mt-8')}>
        <InputGroup className="min-w-[200px] flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput value={text} onChange={(e) => setText(e.target.value)} placeholder={t('project.envSearchPlaceholder')} aria-label={t('project.envSearch')} />
        </InputGroup>
        <Select value={env} onValueChange={(v) => setEnv(v as 'all' | Environment)}>
          <SelectTrigger className="w-48" aria-label={t('project.envFilter')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('project.envAll')}</SelectItem>
            {TARGETS.map((e) => (
              <SelectItem key={e.value} value={e.value}>
                {t(e.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {project && <VarList rows={own} now={now} project={project} empty={t('project.envEmptyProject')} />}
      {!project && <VarList rows={shared} now={now} empty={t('project.envEmpty')} />}
    </>
  )

  return (
    <>
      <PageHeader
        title={project || !data.sample ? t('nav.env') : t('project.envShared')}
        actions={project ? <Copyable text={`forkrail env pull --project ${project}`} className="rounded-xl bg-muted/60 py-1 pr-1 pl-3" /> : undefined}
        description={
          project
            ? t('project.envDescription', { install: t(onServer ? 'project.installServer' : 'project.installAccount') })
            : data.sample
              ? t('project.envSharedDescription')
              : t('project.envTeamDescription')
        }
      />

      {project ? <Changes project={project}>{body}</Changes> : body}
    </>
  )
}

type Changed = (title: string, targets: Target[], branch?: string) => Promise<void>
const ChangedContext = createContext<Changed>(async () => {})

/**
 * After a change: fetch again, and offer the redeploy that applies it to
 * production. The toast's button opens the dialog in the dashboard's layout
 * (`openDeploymentAction`): a form's, or this page's, may be gone by then.
 */
function Changes({ project, children }: { project: string; children: ReactNode }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { data } = useQuery(q.deployments(project))
  const production = data?.deployments.find((d) => d.current)
  const changed: Changed = async (title, targets, branch) => {
    await client.invalidateQueries({ queryKey: ['env'] })
    await client.invalidateQueries({ queryKey: ['settings', project] })
    const redeploy = production && targets.includes('production') ? { label: t('project.redeployProduction'), onClick: () => openDeploymentAction('redeploy', production as Deployment) } : undefined
    const local = targets.includes('development')
    const description = branch
      ? t('project.envNextPreview', { branch: branch })
      : targets.every((t) => t === 'development')
        ? t('project.envPull')
        : local ? t('project.envNextAndPull') : t('project.nextDeployUses')
    // With a button it stays long enough to be read and clicked.
    toast.success(title, { description, action: redeploy, duration: redeploy ? 12_000 : undefined })
  }
  return (
    <ChangedContext value={changed}>
      {children}
    </ChangedContext>
  )
}

const useChanged = () => useContext(ChangedContext)

function failed(what: string, error: string, language: string) {
  toast.error(what, { description: localizeError(error, language), duration: 15_000 })
}

function VarList({ rows, now, project, empty }: { rows: (EnvVar | SharedEnvVar)[]; now: number; project?: string; empty: string }) {
  if (!rows.length) return <div className="rounded-2xl border border-dashed border-input px-4 py-10 text-center text-sm text-muted-foreground">{empty}</div>
  return (
    <div className="overflow-hidden rounded-2xl bg-card shadow-card">
      {rows.map((v) => (
        <VarRow key={`${v.key} ${v.branch ?? ''}`} v={v} now={now} project={project} />
      ))}
    </div>
  )
}

function VarRow({ v, now, project }: { v: EnvVar | SharedEnvVar; now: number; project?: string }) {
  const { t, i18n } = useTranslation()
  const [dialog, setDialog] = useState<'edit' | 'remove' | null>(null)
  const title = useProjectTitles()
  const projects = 'projects' in v ? v.projects.map((p) => title(p)) : null
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b px-5 py-3 transition-colors last:border-0 hover:bg-muted/60 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_170px_auto]">
      <div className="min-w-0">
        <p className="truncate font-mono text-xs font-semibold">{v.key}</p>
        {v.branch ? (
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" title={t('project.envBranchTooltip', { branch: v.branch })}>
            <span className="shrink-0">{t('project.preview')}</span>
            <span className="inline-flex min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 py-px font-mono text-[11px] text-foreground/80">
              <GitBranch className="size-3 shrink-0" />
              <span className="truncate">{v.branch}</span>
            </span>
          </p>
        ) : (
          <p className="mt-0.5 text-xs text-muted-foreground">{envLabel(v.targets, t)}</p>
        )}
      </div>
      <div
        className="col-span-2 flex min-w-0 items-center gap-1.5 text-muted-foreground md:col-span-1"
        title={
          v.branch
            ? t('project.envEncryptedBranch', { branch: v.branch })
            : v.targets.includes('development')
              ? t('project.envEncryptedDev')
              : t('project.envEncrypted')
        }
      >
        <Lock className="size-3.5 shrink-0" />
        <span className="truncate font-mono text-xs">••••••••••••</span>
      </div>
      <div className="hidden text-xs text-muted-foreground md:block">
        {projects ? <Tag title={projects.join(', ')}>{projects.length === 1 ? projects[0] : t('project.envProjectCount', { count: projects.length })}</Tag> : v.updatedAt ? <span>{t('project.envUpdated', { when: ago(v.updatedAt, now, i18n.language) })}</span> : null}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="row-start-1 text-muted-foreground md:row-start-auto" aria-label={t('project.envActions', { key: v.key })}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {project && <DropdownMenuItem onSelect={() => setDialog('edit')}>{t('project.envReplaceValue')}</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => copyText(v.key, t)}>{t('project.envCopyName')}</DropdownMenuItem>
          {project && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog('remove')}>
                {t('project.remove')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {project && dialog === 'edit' && <EditDialog project={project} v={v} onClose={() => setDialog(null)} />}
      {project && dialog === 'remove' && <RemoveDialog project={project} v={v} onClose={() => setDialog(null)} />}
    </div>
  )
}

/**
 * The environments chosen in a form. A developer's are previews only:
 * production's variables are a member's to change, so it's never among them.
 */
function useTargets(initial: Target[]) {
  const previewOnly = useRole() === 'Developer'
  const [chosen, setChosen] = useState<Target[]>(initial)
  return [previewOnly ? chosen.filter((t) => t !== 'production') : chosen, setChosen] as const
}

/**
 * Where a form's value goes, as the control function takes it: the targets,
 * or with a branch, that Git branch's previews alone.
 */
function scopeOf(targets: Target[], branch: Branch) {
  return branch === null ? { targets } : { branch }
}

/** For Preview: every branch (null), or one, by name (empty while it's being typed). */
type Branch = string | null

/** Whether a form can be sent: an environment, or a branch git would allow. */
function scopeReady(targets: Target[], branch: Branch) {
  return branch === null ? targets.length > 0 : !!branch && !branchProblem(branch)
}

/**
 * The environments a form's value is for. With `branch`, Preview's can be for
 * all its branches or one, as a branch's own value over Preview's: then it's
 * Preview's alone.
 */
function TargetChoice({
  targets,
  onChange,
  idPrefix,
  branch,
}: {
  targets: Target[]
  onChange: (t: Target[]) => void
  idPrefix: string
  branch?: { project: string; value: Branch; onChange: (b: Branch) => void }
}) {
  const { t } = useTranslation()
  const previewOnly = useRole() === 'Developer'
  const one = branch !== undefined && branch.value !== null
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="text-sm font-medium">{t('project.envEnvironments')}</span>
        {TARGETS.map((e) => {
          const locked = previewOnly && e.value === 'production'
          const branchOnly = one && e.value !== 'preview'
          return (
            <label
              key={e.value}
              htmlFor={`${idPrefix}-${e.value}`}
              className={`flex items-center gap-2 text-sm ${locked || branchOnly ? 'text-muted-foreground' : ''}`}
              title={locked ? t('project.envProdRestricted') : branchOnly ? t('project.envBranchOnly') : undefined}
            >
              <Checkbox
                id={`${idPrefix}-${e.value}`}
                checked={one ? e.value === 'preview' : targets.includes(e.value)}
                disabled={locked || one}
                onCheckedChange={(on) => onChange(on ? [...targets, e.value] : targets.filter((x) => x !== e.value))}
              />
              {t(e.label)}
            </label>
          )
        })}
        {previewOnly && <span className="text-xs text-muted-foreground">{t('project.envProdRestrictedNote')}</span>}
      </div>
      {branch && (one || targets.includes('preview')) && <BranchChoice {...branch} idPrefix={idPrefix} onPreviewOnly={() => onChange(['preview'])} />}
    </div>
  )
}

/** Preview's branches: all of them, or one, typed or picked from the branches its previews came from. */
function BranchChoice({ project, value, onChange, idPrefix, onPreviewOnly }: { project: string; value: Branch; onChange: (b: Branch) => void; idPrefix: string; onPreviewOnly: () => void }) {
  const { t } = useTranslation()
  const { data } = useQuery(q.deployments(project))
  const seen = [...new Set((data?.deployments ?? []).filter((d) => d.target === 'preview' && d.git?.branch && d.git.branch !== 'HEAD').map((d) => d.git!.branch))].slice(0, 30)
  const problem = value ? branchProblem(value) : null
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t('project.envPreviewBranches')}</span>
        <Select
          value={value === null ? 'all' : 'one'}
          onValueChange={(v) => {
            if (v === 'all') return onChange(null)
            onChange('')
            onPreviewOnly()
          }}
        >
          <SelectTrigger className="w-48" aria-label={t('project.envPreviewBranches')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('project.envAllBranches')}</SelectItem>
            <SelectItem value="one">{t('project.envOneBranch')}</SelectItem>
          </SelectContent>
        </Select>
        {value !== null && (
          <InputGroup className="w-full sm:w-64">
            <InputGroupAddon>
              <GitBranch />
            </InputGroupAddon>
            <InputGroupInput
              value={value}
              onChange={(e) => onChange(e.target.value.trim())}
              placeholder="feature/login"
              list={`${idPrefix}-branches`}
              className="font-mono text-xs md:text-xs"
              aria-label={t('project.branch')}
              aria-invalid={!!problem}
              autoComplete="off"
              spellCheck={false}
              autoFocus
            />
          </InputGroup>
        )}
        <datalist id={`${idPrefix}-branches`}>
          {seen.map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </div>
      {value !== null && (
        <p className={cn('text-xs text-muted-foreground', problem && 'text-error')}>{problem ? t('project.envBranchInvalid') : t('project.envBranchHint')}</p>
      )}
    </div>
  )
}

function AddVariable({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [targets, setTargets] = useTargets(['production', 'preview'])
  const [branch, setBranch] = useState<Branch>(null)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const changed = useChanged()
  const problem = keyProblem(key, t)
  const save = async () => {
    setSaving(true)
    try {
      const r = await setEnvVars({ data: { project, values: { [key]: value }, ...scopeOf(targets, branch) } })
      if (!r.ok) return failed(t('project.envNotSaved', { key: key }), r.error, i18n.language)
      setKey('')
      setValue('')
      await changed(branch === null ? t('project.envSaved', { key: key }) : t('project.envSavedBranch', { key: key, branch: branch }), branch === null ? targets : ['preview'], branch ?? undefined)
    } catch (e) {
      failed(t('project.envNotSaved', { key: key }), (e as Error).message, i18n.language)
    } finally {
      setSaving(false)
    }
  }
  return (
    <form
      className="overflow-hidden rounded-2xl bg-card shadow-card"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="grid gap-4 p-5 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="env-key">{t('project.envKey')}</Label>
          <Input
            id="env-key"
            value={key}
            onChange={(e) => setKey(e.target.value.toUpperCase().replace(/\s+/g, '_'))}
            placeholder="CLIENT_KEY"
            className="font-mono text-xs md:text-xs"
            aria-invalid={!!problem}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="env-value">{t('project.envValue')}</Label>
          <Textarea
            id="env-value"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            rows={1}
            className="min-h-9 rounded-2xl py-2 font-mono text-xs md:text-xs"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="md:col-span-2">
          <TargetChoice targets={targets} onChange={setTargets} idPrefix="env-add" branch={{ project, value: branch, onChange: setBranch }} />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-5 py-3">
        <p className={cn('text-xs text-muted-foreground', problem && 'text-error')}>
          {problem ?? (branch === null && targets.includes('development') ? t('project.envDevHint') : t('project.envWriteOnly'))}
        </p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => setImporting(true)}>
            <FileUp />
            {t('project.envImport')}
          </Button>
          <Button type="submit" disabled={!key || !!problem || !value || !scopeReady(targets, branch) || saving}>
            {saving ? (
              <>
                <Loader2 className="animate-spin" /> {t('project.saving')}
              </>
            ) : (
              t('project.save')
            )}
          </Button>
        </div>
      </div>
      {importing && <ImportDialog project={project} onClose={() => setImporting(false)} />}
    </form>
  )
}

/** A `.env` file's variables: `KEY=value` lines, `export` and quotes allowed, comments skipped. */
export function parseDotenv(text: string): { values: Record<string, string>; skipped: string[] } {
  const values: Record<string, string> = {}
  const skipped: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) {
      skipped.push(line.split('=')[0].slice(0, 40))
      continue
    }
    let value = m[2]
    if (value.startsWith('"') && value.lastIndexOf('"') > 0) {
      value = value.slice(1, value.lastIndexOf('"')).replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    } else if (value.startsWith("'") && value.lastIndexOf("'") > 0) {
      value = value.slice(1, value.lastIndexOf("'"))
    } else {
      value = value.replace(/\s+#.*$/, '').trim()
    }
    if (!value || keyProblem(m[1])) skipped.push(m[1])
    else values[m[1]] = value
  }
  return { values, skipped }
}

function FormDialog({
  title,
  description,
  children,
  working,
  onClose,
  submit,
  disabled,
  destructive,
}: {
  title: string
  description: ReactNode
  children?: ReactNode
  working: boolean
  onClose: () => void
  submit: { label: string; busy: string; run: () => void }
  disabled?: boolean
  destructive?: boolean
}) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={!working}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={working}>
            {t('project.cancel')}
          </Button>
          <Button type="button" variant={destructive ? 'destructive' : 'default'} disabled={disabled || working} onClick={submit.run}>
            {working ? (
              <>
                <Loader2 className="animate-spin" /> {submit.busy}
              </>
            ) : (
              submit.label
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ImportDialog({ project, onClose }: { project: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [text, setText] = useState('')
  const [targets, setTargets] = useTargets(['production', 'preview'])
  const [branch, setBranch] = useState<Branch>(null)
  const [working, setWorking] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const changed = useChanged()
  const { values, skipped } = parseDotenv(text)
  const keys = Object.keys(values)
  const run = async () => {
    setWorking(true)
    try {
      const r = await setEnvVars({ data: { project, values, ...scopeOf(targets, branch) } })
      if (!r.ok) return failed(t('project.envImportFailed'), r.error, i18n.language)
      await changed(branch === null ? (keys.length === 1 ? t('project.envImportedOne', { count: keys.length }) : t('project.envImported', { count: keys.length })) : (keys.length === 1 ? t('project.envImportedBranchOne', { count: keys.length, branch }) : t('project.envImportedBranch', { count: keys.length, branch })), branch === null ? targets : ['preview'], branch ?? undefined)
      onClose()
    } catch (e) {
      failed(t('project.envImportFailed'), (e as Error).message, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <FormDialog
      title={t('project.envImportTitle')}
      description={t('project.envImportHint')}
      working={working}
      onClose={onClose}
      disabled={!keys.length || !scopeReady(targets, branch)}
      submit={{ label: keys.length ? keys.length === 1 ? t('project.envSaveOne', { count: keys.length }) : t('project.envSaveMany', { count: keys.length }) : t('project.save'), busy: t('project.saving'), run }}
    >
      <div className="grid gap-3">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          placeholder={'API_KEY=…\nDATABASE_URL="postgres://…"'}
          className="rounded-2xl font-mono text-xs md:text-xs"
          autoComplete="off"
          spellCheck={false}
          aria-label={t('project.envContents')}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}>
            {t('project.envChooseFile')}
          </Button>
          <input
            ref={file}
            type="file"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (f && f.size < 256 * 1024) setText(await f.text())
              e.target.value = ''
            }}
          />
          <span className="text-xs text-muted-foreground">
            {keys.length ? t('project.envFound', { count: keys.length, keys: keys.slice(0, 6).join(', '), ellipsis: keys.length > 6 ? '…' : '' }) : t('project.envFoundNone')}
            {skipped.length > 0 && t('project.envSkipped', { count: skipped.length, keys: skipped.slice(0, 4).join(', '), ellipsis: skipped.length > 4 ? '…' : '' })}
          </span>
        </div>
        <TargetChoice targets={targets} onChange={setTargets} idPrefix="env-import" branch={{ project, value: branch, onChange: setBranch }} />
      </div>
    </FormDialog>
  )
}

const targetsOf = (v: EnvVar) => TARGETS.map((t) => t.value).filter((t) => v.targets.includes(t))

function EditDialog({ project, v, onClose }: { project: string; v: EnvVar; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [value, setValue] = useState('')
  const [targets, setTargets] = useTargets(targetsOf(v))
  const [working, setWorking] = useState(false)
  const changed = useChanged()
  // A branch's own value stays its own.
  const scope = v.branch ? { branch: v.branch } : { targets }
  const run = async () => {
    setWorking(true)
    try {
      const r = await setEnvVars({ data: { project, values: { [v.key]: value }, ...scope } })
      if (!r.ok) return failed(t('project.envEditNotSaved', { key: v.key }), r.error, i18n.language)
      await changed(t('project.envReplaced', { key: v.key }), v.branch ? ['preview'] : targets, v.branch)
      onClose()
    } catch (e) {
      failed(t('project.envEditNotSaved', { key: v.key }), (e as Error).message, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <FormDialog
      title={t('project.envEditTitle', { key: v.key })}
      description={
        v.branch
          ? t('project.envEditBranchHint', { branch: v.branch })
          : t('project.envEditHint')
      }
      working={working}
      onClose={onClose}
      disabled={!value || (!v.branch && !targets.length)}
      submit={{ label: t('project.save'), busy: t('project.saving'), run }}
    >
      <div className="grid gap-3">
        <Textarea value={value} onChange={(e) => setValue(e.target.value)} rows={3} className="rounded-2xl font-mono text-xs md:text-xs" autoComplete="off" spellCheck={false} aria-label={t('project.envNewValue')} autoFocus />
        {!v.branch && <TargetChoice targets={targets} onChange={setTargets} idPrefix={`env-edit-${v.key}`} />}
      </div>
    </FormDialog>
  )
}

function RemoveDialog({ project, v, onClose }: { project: string; v: EnvVar; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [targets, setTargets] = useTargets(targetsOf(v))
  const [working, setWorking] = useState(false)
  const changed = useChanged()
  const run = async () => {
    setWorking(true)
    try {
      const r = await removeEnvVar({ data: { project, key: v.key, ...(v.branch ? { branch: v.branch } : { targets }) } })
      if (!r.ok) return failed(t('project.envNotRemoved', { key: v.key }), r.error, i18n.language)
      await changed(v.branch ? t('project.envRemovedBranch', { key: v.key, branch: v.branch }) : t('project.envRemoved', { key: v.key }), v.branch ? ['preview'] : targets, v.branch)
      onClose()
    } catch (e) {
      failed(t('project.envNotRemoved', { key: v.key }), (e as Error).message, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <FormDialog
      title={t('project.envRemoveTitle', { key: v.key })}
      description={
        v.branch
          ? t('project.envRemoveBranchHint', { branch: v.branch, key: v.key })
          : t('project.envRemoveHint')
      }
      working={working}
      onClose={onClose}
      disabled={!v.branch && !targets.length}
      destructive
      submit={{ label: t('project.remove'), busy: t('project.removing'), run }}
    >
      {!v.branch && <TargetChoice targets={targets} onChange={setTargets} idPrefix={`env-rm-${v.key}`} />}
    </FormDialog>
  )
}
