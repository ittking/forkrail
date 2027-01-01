/*
 * The New project page (routes/_app.new.tsx): import from GitHub and deploy from the terminal side
 * by side, the same height, then, the width of the page, an upload of the project's folder or zip
 * from the browser (lib/drop.ts), deployed like a terminal's (lib/uploads-api.ts), and the
 * templates. The Projects page shows the ways in and the templates while there's no project yet.
 */

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { Bot, Check, ChevronRight, ChevronUp, Copy, FileArchive, FolderUp, Loader2, Rocket, Terminal, TriangleAlert, Upload, X } from 'lucide-react'
import { toast } from 'sonner'

import { BuildSettingsSection, buildSettingsReady } from '#/components/build-settings'
import { localizedProjectNameProblem, projectMemberMessage, slugify } from '#/components/dialogs'
import { ImportRepository } from '#/components/import-repository'
import { GithubMark } from '#/components/logos'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '#/components/ui/select'
import { localizeError } from '#/i18n/errors'
import { newProject, q } from '#/lib/api'
import { NO_BUILD_SETTINGS, cleanBuildSettings, hasBuildSettings, type BuildSettings } from '#/lib/build-settings'
import { AUTO, PRESETS } from '#/lib/presets'
import { cn } from '#/lib/utils'

import { ANY_OTHER, CHAT_APPS, SHOWN, agentsFor, loginLine, type Agent } from '#/lib/agents'
import { MAX_BYTES, MAX_FILES, fromDrop, fromFileList, fromZip, mb, pageAddress, prepare, put, withHome, zipFiles, type Prepared } from '#/lib/drop'
import { freeName } from '#/lib/git'
import { changesProjects, useRole } from '#/lib/roles'
import { TEMPLATES, type Template } from '#/lib/template-list'
import { deployTemplate, deployUpload, startUpload } from '#/lib/uploads-api'

import { AgentLogo as Logo, CopyChip, INSTALL, Line, StepText, copyFor, useDashboard, useOs, type Os } from './agents-ui'

/** The domain the install's projects answer under: this dashboard is `dashboard.<domain>`. */
function useAppDomain(): string {
  const host = new URL(useDashboard()).hostname
  // On this computer (development, sample data) there's none: the sample projects' own.
  return /^[^.]+\.[^.]+\..+$/.test(host) && !/^[\d.]+$/.test(host) ? host.slice(host.indexOf('.') + 1) : 'forkrail.com'
}

/** Every project's name: its id, and what it was renamed to. Undefined until they're read. */
function useTaken(): string[] | undefined {
  const names = useQuery(q.projectNames()).data
  const titles = useQuery(q.projectTitles()).data
  return names && titles ? [...names.map((p) => p.name), ...Object.values(titles)] : undefined
}

const CARD = 'flex flex-col overflow-hidden rounded-2xl bg-card shadow-card'

/**
 * Git and the terminal side by side, the same height: a few repositories with their search, and
 * the CLI's install line with the coding agents. Taking up the search (or a repository) widens Git
 * to the page and lists them all; the terminal's card follows it, as wide. `start` (the page's
 * ?open=, from the Projects page's ways in) opens Git wide at first.
 */
export function NewProjectWays({ start }: { start?: 'git' | 'terminal' }) {
  const { t } = useTranslation()
  const [wide, setWide] = useState(start === 'git')
  return (
    <div className="grid gap-4">
      {/* Side by side from a wide screen; below it each has the page's width, the terminal's laid out across it. */}
      <div className="grid gap-4 xl:grid-cols-2">
        <section id="new-git" className={cn(CARD, wide && 'xl:col-span-2')}>
          <div className="flex items-start justify-between gap-3 px-5 pt-4">
            <div className="min-w-0">
              <h2 className="title flex items-center gap-2">
                <GithubMark className="size-4" />
                {t('create.importGit')}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">{t('create.importGitHint')}</p>
            </div>
            {wide && (
              <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" onClick={() => setWide(false)}>
                {t('create.showLess')}
                <ChevronUp />
              </Button>
            )}
          </div>
          <div className="flex-1 px-5 pt-3 pb-5">
            <ImportRepository limit={wide ? undefined : SHORT_LIST} onSearch={() => setWide(true)} onChosen={(chosen) => chosen && setWide(true)} />
          </div>
        </section>
        <TerminalCard wide={wide} />
      </div>
      <UploadCard />
    </div>
  )
}

/** The repositories a narrow Git card lists until its search is taken up. */
const SHORT_LIST = 3

/* ── deploy from the terminal ────────────────────────────────── */

/**
 * The CLI's install line (and the two commands after it), then the coding agents: each copies its
 * setup, and "More" opens every agent's. Beside Git, or under it the width of the page when Git is wide.
 */
function TerminalCard({ wide }: { wide: boolean }) {
  const { t } = useTranslation()
  const [os, setOs] = useOs()
  const [more, setMore] = useState(false)
  const [empty, setEmpty] = useState(false)
  const mayCreate = changesProjects(useRole())
  const dashboard = useDashboard()
  const agents = agentsFor(dashboard)
  const other: Os = os === 'windows' ? 'unix' : 'windows'
  return (
    <section id="new-terminal" className={cn(CARD, '@container', wide && 'xl:col-span-2')}>
      <div className="px-5 pt-4">
        <h2 className="title flex items-center gap-2">
          <Terminal className="size-4" />
          {t('create.deployTerminal')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('create.deployTerminalHint')}</p>
      </div>
      {/* Its own width decides: the install line and the agents side by side only where both fit whole. */}
      <div className="grid flex-1 content-start gap-5 px-5 pt-3 pb-5 @4xl:grid-cols-2 @4xl:gap-8">
        <div className="grid content-start gap-2">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium">{t('create.installCli')}</span>
            <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setOs(other)}>
              {t(other === 'windows' ? 'create.switchToWindows' : 'create.switchToUnix')}
            </button>
          </div>
          <Line text={INSTALL[os].line} />
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {t('create.terminalCommands')}
            <CopyChip text={loginLine(dashboard)} />
            <CopyChip text="forkrail --prod" />
          </p>
          {mayCreate && (
            <p className="text-xs text-muted-foreground">
              <Trans i18nKey="create.emptyProjectLink" components={{ create: <button type="button" onClick={() => setEmpty(true)} className="font-medium text-foreground underline-offset-4 hover:underline" /> }} />
            </p>
          )}
        </div>
        <div className="grid content-start gap-2 border-t pt-4 @4xl:border-t-0 @4xl:border-l @4xl:pt-0 @4xl:pl-8">
          <div className="flex items-baseline justify-between gap-2">
            <span className="flex items-center gap-2 text-sm font-medium">
              <Bot className="size-4" />
              {t('create.agentDeploy')}
            </span>
            <button type="button" onClick={() => setMore(true)} className="flex items-center gap-0.5 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              {t('create.moreAgents')}
              <ChevronRight className="size-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {SHOWN.map((id) => (
              <AgentButton key={id} agent={agents.find((a) => a.id === id)!} />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('create.agentClickHint')}</p>
        </div>
      </div>
      <AgentsDialog open={more} onOpenChange={setMore} />
      <EmptyDialog open={empty} onClose={() => setEmpty(false)} />
    </section>
  )
}

function AgentButton({ agent }: { agent: Agent }) {
  const { t } = useTranslation()
  const [done, setDone] = useState(false)
  const agentName = agent.id === CHAT_APPS ? t('create.chatAgents') : agent.name
  return (
    <button
      type="button"
      title={t('create.copyAgentSetup', { agent: agentName })}
      onClick={async () => {
        if (!(await copyFor(agent, t))) return
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
      className="group flex min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-sm transition-colors hover:border-foreground/30 hover:bg-muted/50"
    >
      {/* The copy sign takes the logo's place on hover: the name keeps the whole row, so "Claude Code" shows in full. */}
      <span className="relative size-5 shrink-0">
        {done ? (
          <Check className="size-5 p-0.5 text-success" />
        ) : (
          <>
            <Logo agent={agent} className="size-5 transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0" />
            <Copy className="absolute inset-0 size-5 p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          </>
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{agentName}</span>
    </button>
  )
}

/** Every agent's setup, the ones on the page included: a list of them, and the chosen one's steps. */
function AgentsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const dashboard = useDashboard()
  const agents = agentsFor(dashboard)
  const first = agents.find((a) => !SHOWN.includes(a.id))?.id ?? agents[0].id
  const [chosen, setChosen] = useState(first)
  useEffect(() => {
    if (open) setChosen(first)
  }, [open, first])
  const agent = agents.find((a) => a.id === chosen)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-6 pt-6 pb-4">
          <DialogTitle>{t('create.agentSetup')}</DialogTitle>
          <DialogDescription>
            <Trans i18nKey="create.agentSetupDescription" components={{ server: <code className="font-mono text-xs" />, login: <code className="font-mono text-xs">{loginLine(dashboard)}</code> }} />
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-h-[26rem] sm:grid-cols-[13rem_minmax(0,1fr)]">
          <nav className="flex gap-1 overflow-x-auto border-b p-2 sm:flex-col sm:overflow-visible sm:border-r sm:border-b-0">
            {agents.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => setChosen(a.id)}
                className={cn(
                  'flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted',
                  chosen === a.id && 'bg-muted font-medium',
                )}
              >
                <Logo agent={a} className="size-4 shrink-0" />
                {a.id === CHAT_APPS ? t('create.chatAgents') : a.name}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setChosen('other')}
              className={cn('flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-muted', chosen === 'other' && 'bg-muted font-medium')}
            >
              <Bot className="size-4 shrink-0" />
              {t('create.agentOther')}
            </button>
          </nav>
          <div className="grid content-start gap-4 p-6">
            <span className="flex items-center gap-2.5 font-medium">
              {agent ? <Logo agent={agent} className="size-5" /> : <Bot className="size-5" />}
              {agent ? (agent.id === CHAT_APPS ? t('create.chatAgents') : agent.name) : t('create.agentOther')}
            </span>
            {agent?.open && (
              <Button asChild size="sm" variant="outline" className="justify-self-start">
                <a href={agent.open}>
                  <Logo agent={agent} className="size-4" />
                  {t('create.agentAdd', { agent: agent.name })}
                </a>
              </Button>
            )}
            {(agent?.steps ?? [ANY_OTHER]).map((step, i) => (
              <StepText key={`${chosen}-${i}`} step={step} />
            ))}
            <p className="border-t pt-4 text-xs text-muted-foreground">
              {t('create.agentNext')}
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/* ── upload a folder or zip ──────────────────────────────────── */

function uploadError(message: string, t: TFunction, language: string) {
  if (message === 'Drop a folder or a .zip file.') return t('create.dropInvalid')
  if (message === 'The upload didn’t get through. Check your connection and try again.') return t('create.uploadNetwork')
  const status = /^The upload was refused \(([0-9]+)\)\. Try again in a moment\.$/.exec(message)
  if (status) return t('create.uploadRefused', { status: status[1] })
  if (/^More than .+ files: is this the right folder\?$/.test(message)) {
    return t('create.uploadTooManyFiles', { limit: (MAX_FILES * 2).toLocaleString(language) })
  }
  const unreadable = /^([\s\S]+) isn't a zip this page can read \(([\s\S]*)\)\.$/.exec(message)
  if (unreadable) return t('create.uploadZipUnreadable', { file: unreadable[1], error: localizeError(unreadable[2], language) })
  const large = /^([\s\S]+) unpacks to (.+): more than an upload can hold\.$/.exec(message)
  if (large) return t('create.uploadZipTooLarge', { file: large[1], size: large[2] })
  return localizeError(message, language)
}

type Reading = { source: 'drop' } | { source: 'files'; count: number } | { source: 'zip'; file: string }
type UploadStep = { kind: 'zip' } | { kind: 'zipProgress'; done: number; total: number } | { kind: 'address' } | { kind: 'upload'; size: string; share: number } | { kind: 'build' }
type Phase = { at: 'idle' } | { at: 'reading'; what: Reading } | { at: 'ready'; p: Prepared } | { at: 'sending'; p: Prepared; step: UploadStep } | { at: 'failed'; message: string }

function uploadStep(step: UploadStep, t: TFunction, language: string) {
  switch (step.kind) {
    case 'zip':
      return t('create.zipping')
    case 'zipProgress':
      return t('create.zipProgress', { shown: step.done.toLocaleString(language), total: step.total.toLocaleString(language) })
    case 'address':
      return t('create.gettingUploadAddress')
    case 'upload':
      return t('create.uploadProgress', { size: step.size, progress: step.share.toLocaleString(language, { style: 'percent' }) })
    case 'build':
      return t('create.startingBuild')
  }
}

function UploadCard() {
  const { t, i18n } = useTranslation()
  const [phase, setPhase] = useState<Phase>({ at: 'idle' })
  const [over, setOver] = useState(false)
  const folder = useRef<HTMLInputElement>(null)
  const zip = useRef<HTMLInputElement>(null)

  const read = async (what: Reading, get: () => Promise<Prepared>) => {
    setPhase({ at: 'reading', what })
    try {
      setPhase({ at: 'ready', p: await get() })
    } catch (e) {
      setPhase({ at: 'failed', message: (e as Error).message })
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    const items = e.dataTransfer.items
    void read({ source: 'drop' }, async () => {
      const got = await fromDrop(items)
      if (!got) throw new Error('Drop a folder or a .zip file.')
      if (got.zip) {
        const z = await fromZip(got.zip)
        return prepare(z.name, z.listed, [], true)
      }
      return prepare(got.name, got.listed, got.pruned)
    })
  }

  return (
    <section className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4">
        <div>
          <h2 className="title flex items-center gap-2">
            <Upload className="size-4" />
            {t('create.uploadProject')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('create.uploadHint')}</p>
        </div>
        {phase.at === 'ready' && (
          <Button variant="ghost" size="sm" onClick={() => setPhase({ at: 'idle' })}>
            <X />
            {t('create.chooseAnother')}
          </Button>
        )}
      </div>
      <input
        ref={folder}
        type="file"
        hidden
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        onChange={(e) => {
          const files = e.target.files
          if (files?.length) void read({ source: 'files', count: files.length }, () => {
            const got = fromFileList(files)
            return prepare(got.name, got.listed, [], true)
          })
          e.target.value = ''
        }}
      />
      <input
        ref={zip}
        type="file"
        hidden
        accept=".zip,application/zip"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void read({ source: 'zip', file: file.name }, async () => {
            const z = await fromZip(file)
            return prepare(z.name, z.listed, [], true)
          })
          e.target.value = ''
        }}
      />
      <div className="p-5">
        {phase.at === 'ready' || phase.at === 'sending' ? (
          <Ready phase={phase} setPhase={setPhase} />
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={onDrop}
            className={cn(
              'flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors',
              over ? 'border-foreground/50 bg-muted/60' : 'border-border',
            )}
          >
            {phase.at === 'reading' ? (
              <>
                <Loader2 className="size-6 animate-spin text-muted-foreground" />
                <p className="text-sm">{phase.what.source === 'drop'
                    ? t('create.dropReading')
                    : phase.what.source === 'zip'
                      ? t('create.readingZip', { file: phase.what.file })
                      : t('create.readingFiles', { count: phase.what.count, files: phase.what.count.toLocaleString(i18n.language) })}</p>
              </>
            ) : (
              <>
                <FolderUp className="size-7 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">{t('create.dropProject')}</p>
                  <p className="mt-1 max-w-xl text-xs text-muted-foreground">
                    {t('create.dropHint')}
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => folder.current?.click()}>
                    <FolderUp />
                    {t('create.chooseFolder')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => zip.current?.click()}>
                    <FileArchive />
                    {t('create.chooseZip')}
                  </Button>
                </div>
                {phase.at === 'failed' && <p className="text-sm text-destructive">{uploadError(phase.message, t, i18n.language)}</p>}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

/** The home page menu's "No home page": no file is called this, as a path has no space at its start. */
const NO_HOME = ' none'

const VALID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

function Ready({ phase, setPhase }: { phase: Extract<Phase, { at: 'ready' | 'sending' }>; setPhase: (p: Phase) => void }) {
  const { t, i18n } = useTranslation()
  const p = phase.p
  const filled = slugify(p.name) || 'my-project'
  const [name, setName] = useState(filled)
  const [useEnv, setUseEnv] = useState(true)
  const [production, setProduction] = useState(false)
  const [build, setBuild] = useState<BuildSettings>(NO_BUILD_SETTINGS)
  // The page at `/` of a static site without an index.html: its only page, or the one chosen ('' until then).
  const [home, setHome] = useState(p.pages.length === 1 ? p.pages[0] : '')
  const domain = useAppDomain()
  const taken = useTaken()
  const role = useRole()
  const navigate = useNavigate()
  const client = useQueryClient()
  // The project this page made, when its first deployment didn't start: trying again is still a new project's.
  const [made, setMade] = useState<string | null>(null)
  // As it was when Deploy was pressed: the project made meanwhile doesn't turn the button into a preview's.
  const [existed, setExisted] = useState<boolean | null>(null)
  const exists = existed ?? (name !== made && !!taken?.includes(name))
  const envNames = Object.keys(p.env.values)
  const sending = phase.at === 'sending'
  const nameProblem = exists || sending ? null : (localizedProjectNameProblem(name, [], t, i18n.language) ?? (changesProjects(role) ? null : projectMemberMessage(role, t('create.projectCreatePermission'), t)))
  // A new project's first deployment is production, so its address answers; an existing one's a preview unless asked.
  const toProduction = !exists || production
  // A build, or an output folder of its own, makes its pages itself.
  const asksHome = p.pages.length > 0 && (exists || (!build.buildCommand && !build.outputDirectory))

  const deploy = async () => {
    const at = (step: UploadStep) => setPhase({ at: 'sending', p, step })
    setExisted(exists)
    const files = asksHome ? withHome(p.files, home) : p.files
    try {
      at({ kind: 'zip' })
      const { blob, sha256 } = await zipFiles(files, (n) => at({ kind: 'zipProgress', done: n, total: files.length }))
      at({ kind: 'address' })
      // A new project's Build and Output Settings are saved before its first build; an existing one keeps its own.
      const settings = !exists && hasBuildSettings(build) ? cleanBuildSettings(build) : undefined
      const started = await startUpload({ data: { project: name, sha256, bytes: blob.size, env: useEnv && envNames.length ? p.env.values : undefined, build: settings, isNew: !exists && name !== made } })
      if (started.made) setMade(name)
      if (!started.ok) throw new Error(started.error)
      if (!started.place.exists) {
        await put(started.place.url!, started.place.headers ?? [], blob, (share) => at({ kind: 'upload', size: mb(blob.size), share }))
      }
      at({ kind: 'build' })
      const deployed = await deployUpload({ data: { project: name, sha256, bytes: blob.size, files: files.length, production: toProduction } })
      if (!deployed.ok) throw new Error(deployed.error)
      void client.invalidateQueries()
      toast.success(t('create.uploadBuilding', { name: deployed.project }), { description: toProduction ? t('create.uploadBuildProduction') : t('create.uploadBuildPreview') })
      await navigate({ to: '/projects/$project/deployments/$id', params: { project: deployed.project, id: deployed.id } })
    } catch (e) {
      setExisted(null)
      void client.invalidateQueries({ queryKey: ['project-names'] })
      setPhase({ at: 'ready', p })
      toast.error(t('create.uploadDeployFailed'), { description: uploadError((e as Error).message, t, i18n.language), duration: 20_000 })
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="grid content-start gap-4">
        <div className="grid gap-2">
          <Label htmlFor="upload-name">{t('create.projectName')}</Label>
          <Input id="upload-name" value={name} onChange={(e) => setName(slugify(e.target.value))} disabled={sending} />
          <p className={cn('text-xs', nameProblem ? 'text-destructive' : 'text-muted-foreground')}>
            {nameProblem ?? (exists ? t('create.uploadExisting', { name }) : t('create.uploadNew', { name, domain }))}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {p.kind ? <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">{p.kind === 'Static site' ? t('create.uploadStatic') : p.kind}</span> : <span className="flex items-center gap-1 text-xs text-warning"><TriangleAlert className="size-3.5" />{t('create.uploadUnknownApp')}</span>}
          <span className="text-muted-foreground">
            {t('create.uploadFiles', { count: p.files.length, files: p.files.length.toLocaleString(i18n.language), size: mb(p.bytes) })}
          </span>
        </div>
        {asksHome && (
          <div className="grid gap-2">
            <Label htmlFor="upload-home">{t('create.homePage')}</Label>
            <Select value={home} onValueChange={setHome} disabled={sending}>
              <SelectTrigger id="upload-home" className="w-full">
                <SelectValue placeholder={t('create.choosePage')} />
              </SelectTrigger>
              <SelectContent>
                {p.pages.map((page) => (
                  <SelectItem key={page} value={page}>
                    {pageAddress(p.files, page).slice(1)}
                  </SelectItem>
                ))}
                <SelectSeparator />
                <SelectItem value={NO_HOME}>{t('create.noHomePage')}</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {!home
                ? t('create.uploadHomeMissing')
                : home === NO_HOME
                  ? t('create.uploadHomeNone', { path: pageAddress(p.files, p.pages[0]) })
                  : t('create.uploadHomeChosen', { path: pageAddress(p.files, home) })}
            </p>
          </div>
        )}
        {envNames.length > 0 && (
          <label className="flex items-start gap-2.5 rounded-xl border p-3">
            <Checkbox checked={useEnv} onCheckedChange={(v) => setUseEnv(v === true)} disabled={sending} className="mt-0.5" />
            <span className="grid gap-1.5">
              <span className="text-sm">
                {t('create.uploadEnvAdd', { count: envNames.length, variables: envNames.length.toLocaleString(i18n.language), files: p.env.files.join(', ') })}
              </span>
              <span className="text-xs text-muted-foreground">{t(role === 'Developer' ? 'create.uploadEnvPreview' : 'create.uploadEnvProduction')}</span>
              <span className="flex flex-wrap gap-1">
                {envNames.slice(0, 12).map((k) => (
                  <code key={k} className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs">
                    {k}
                  </code>
                ))}
                {envNames.length > 12 && <span className="text-2xs text-muted-foreground">{t('create.uploadEnvMore', { count: envNames.length - 12 })}</span>}
              </span>
              {p.env.left.length > 0 && <span className="text-2xs text-muted-foreground">{t('create.uploadEnvLeft', { keys: p.env.left.join(', ') })}</span>}
            </span>
          </label>
        )}
        {exists ? (
          changesProjects(role) && <label className="flex items-center gap-2.5 text-sm">
            <Checkbox checked={production} onCheckedChange={(v) => setProduction(v === true)} disabled={sending} />
            {t('create.uploadAsProduction')}
          </label>
        ) : (
          <BuildSettingsSection value={build} onChange={setBuild} preset={PRESETS.find((x) => x.name === p.kind)?.slug ?? AUTO} disabled={sending} idPrefix="upload-build" />
        )}
        {p.problem && <p className="text-sm text-destructive">{
          !p.files.length ? t('create.uploadEmpty')
            : p.files.length > MAX_FILES ? t('create.uploadFileLimit', { files: p.files.length.toLocaleString(i18n.language), limit: MAX_FILES.toLocaleString(i18n.language) })
              : p.bytes > MAX_BYTES ? t('create.uploadSizeLimit', { size: mb(p.bytes) })
                : localizeError(p.problem, i18n.language)
        }</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void deploy()} disabled={sending || !taken || !!p.problem || (asksHome && !home) || !!nameProblem || !VALID.test(name) || (!exists && !buildSettingsReady(build))}>
            {sending ? <Loader2 className="animate-spin" /> : <Rocket />}
            {t(toProduction ? 'create.deploy' : 'create.uploadPreview')}
          </Button>
          {sending && <span className="text-sm text-muted-foreground">{uploadStep(phase.step, t, i18n.language)}</span>}
        </div>
      </div>
      <div className="grid content-start gap-2 self-start rounded-xl bg-muted/40 p-4 ring-1 ring-border">
        <span className="text-sm font-medium">{t('create.notUploaded')}</span>
        {p.skipped.length ? (
          p.skipped.map((s) => (
            <div key={s.reason} className="flex items-start justify-between gap-3 text-xs">
              <span className="text-muted-foreground">
                {t(`create.uploadSkip-${s.reason}`)}
                {s.folders.length > 0 && <span className="block font-mono text-2xs text-subtle">{s.folders.join(', ')}</span>}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">{s.files ? t(s.bytes ? 'create.uploadSkipSize' : 'create.uploadSkipCount', { count: s.files, files: s.files.toLocaleString(i18n.language), size: mb(s.bytes) }) : t('create.uploadNotRead')}</span>
            </div>
          ))
        ) : (
          <span className="text-xs text-muted-foreground">{t('create.uploadAll')}</span>
        )}
      </div>
    </div>
  )
}

/* ── templates ───────────────────────────────────────────────── */

/** The templates, sites first; `named` (the page's ?template=) opens that one's dialog. */
export function Templates({ named, title, className = 'mt-10' }: { named?: string; title?: string; className?: string }) {
  const { t } = useTranslation()
  const [template, setTemplate] = useState<Template | null>(() => TEMPLATES.find((t) => t.id === named) ?? null)
  return (
    <>
      <h2 className={cn('mb-3 title', className)}>{title ?? t('create.templateStart')}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {TEMPLATES.filter((t) => t.preview).map((t) => (
          <button key={t.id} type="button" onClick={() => setTemplate(t)} className={cn(TEMPLATE_CARD, 'flex-col')}>
            <span className="block aspect-[16/10] overflow-hidden border-b bg-muted">
              <img src={t.preview} alt="" loading="lazy" className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]" />
            </span>
            <TemplateText t={t} />
          </button>
        ))}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {TEMPLATES.filter((t) => !t.preview).map((t) => (
          <button key={t.id} type="button" onClick={() => setTemplate(t)} className={cn(TEMPLATE_CARD, 'flex-col sm:flex-row')}>
            <pre className="overflow-hidden border-b bg-code p-4 font-mono text-[11px] leading-relaxed text-muted-foreground sm:w-[55%] sm:shrink-0 sm:border-r sm:border-b-0">{t.code}</pre>
            <TemplateText t={t} />
          </button>
        ))}
      </div>
      <TemplateDialog template={template} onClose={() => setTemplate(null)} />
    </>
  )
}

const TEMPLATE_CARD =
  'group flex overflow-hidden rounded-2xl bg-card text-left shadow-card outline-none transition-shadow hover:ring-1 hover:ring-foreground/20 focus-visible:ring-[3px] focus-visible:ring-ring/50'

function TemplateText({ t }: { t: Template }) {
  const { t: translate } = useTranslation()
  return (
    <span className="flex flex-1 flex-col gap-1 p-4">
      <span className="text-sm font-medium">{translate(`create.templateTitle-${t.id}`, { defaultValue: t.title })}</span>
      <span className="text-sm text-muted-foreground">{translate(`create.templateBody-${t.id}`, { defaultValue: t.body })}</span>
      <span className="mt-auto pt-2 text-xs text-subtle">{t.id === 'astro-blog' ? translate('create.templateAstroStack') : t.stack}</span>
    </span>
  )
}

/** Name a project started from a template; its production deployment builds at once. */
function TemplateDialog({ template, onClose }: { template: Template | null; onClose: () => void }) {
  const { t: translate, i18n } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()

  const deploy = async (template: Template, project: string) => {
    const made: { ok: true; project: string; deployment?: string | null; deployError?: string | null } | { ok: false; error: string } =
      template.from === 'dashboard' ? await deployTemplate({ data: { project, template: template.id } }) : await newProject({ data: { project, template: template.id } })
    if (!made.ok) throw new Error(made.error)
    void client.invalidateQueries()
    onClose()
    if (made.deployment) {
      toast.success(translate('create.projectCreated', { name: made.project }), { description: translate('create.templateBuilding', { template: translate(`create.templateTitle-${template.id}`, { defaultValue: template.title }) }) })
      await navigate({ to: '/projects/$project/deployments/$id', params: { project: made.project, id: made.deployment } })
    } else {
      toast.warning(translate('create.templateFailed', { name: made.project }), { description: made.deployError ? localizeError(made.deployError, i18n.language) : undefined, duration: 20_000 })
      await navigate({ to: '/projects/$project', params: { project: made.project } })
    }
  }

  return (
    <NameDialog
      open={!!template}
      onClose={onClose}
      name={template?.name ?? ''}
      title={template ? translate('create.templateNew', { template: translate(`create.templateTitle-${template.id}`, { defaultValue: template.title }) }) : translate('create.templateNewGeneric')}
      description={translate('create.templateDescription')}
      action={
        <>
          <Rocket />
          {translate('create.deploy')}
        </>
      }
      create={(project) => deploy(template!, project)}
    />
  )
}

/** A project with nothing in it yet: its env vars, domains and settings can be set before its first deployment. */
function EmptyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const client = useQueryClient()
  return (
    <NameDialog
      open={open}
      onClose={onClose}
      name=""
      title={t('create.emptyProjectTitle')}
      description={t('create.emptyProjectDescription')}
      action={t('create.createProject')}
      create={async (project) => {
        const made = await newProject({ data: { project } })
        if (!made.ok) throw new Error(made.error)
        void client.invalidateQueries()
        onClose()
        toast.success(t('create.projectCreated', { name: made.project }), { description: t('create.projectDeployCommand', { command: `forkrail deploy --project ${made.project}` }) })
        await navigate({ to: '/projects/$project', params: { project: made.project } })
      }}
    />
  )
}

/** Asks for a new project's name, `name` or the next free one filled in, and has `create` make it (it throws why not). */
function NameDialog({
  open,
  onClose,
  name: suggested,
  title,
  description,
  action,
  create,
}: {
  open: boolean
  onClose: () => void
  name: string
  title: string
  description: string
  action: ReactNode
  create: (project: string) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const [name, setName] = useState('')
  const [working, setWorking] = useState(false)
  const domain = useAppDomain()
  const slug = slugify(name)
  const taken = useTaken()
  const problem = !open || working ? null : localizedProjectNameProblem(slug, taken ?? [], t, i18n.language)
  // Filled in once it opens and the names are known: the names read again later don't write over what's typed.
  const known = taken !== undefined
  useEffect(() => {
    if (open) setName(suggested && freeName(suggested, taken ?? []))
  }, [open, suggested, known])

  const submit = async () => {
    setWorking(true)
    try {
      await create(slug)
    } catch (e) {
      toast.error(t('create.projectCreateFailed', { name: slug }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setWorking(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !working && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault()
            if (VALID.test(slug) && !problem && !working) void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="new-name">{t('create.projectName')}</Label>
            <Input id="new-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="my-app" autoFocus autoComplete="off" spellCheck={false} />
            <p className={cn('text-xs', problem ? 'text-destructive' : 'text-muted-foreground')}>{problem ?? (slug ? `${slug}.${domain}` : t('create.projectAddressExample', { domain }))}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={working}>
              {t('create.cancel')}
            </Button>
            <Button type="submit" disabled={!VALID.test(slug) || !!problem || working}>
              {working && <Loader2 className="animate-spin" />}
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ── the first project ───────────────────────────────────────── */

/** The three ways in, as on the New project page; a click opens that one there. */
const WAYS = [
  { open: 'git', icon: GithubMark, title: 'home.git', body: 'home.push' },
  { open: 'terminal', icon: Terminal, title: 'home.terminal', body: 'home.agent' },
  { open: undefined, icon: Upload, title: 'home.upload', body: 'home.zip' },
] as const

/** The projects page with none yet: the ways in, short, then the templates as the New project page shows them. */
export function NoProjects() {
  const { t } = useTranslation()
  return (
    <div className="grid">
      <div className="rounded-2xl bg-card p-5 shadow-card">
        <p className="text-sm font-medium">{t('home.empty')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('home.first')}</p>
        <div className="mt-4 grid gap-2.5 @2xl:grid-cols-3">
          {WAYS.map((w) => (
            <Link
              key={w.title}
              to="/new"
              search={w.open ? { open: w.open } : {}}
              className="flex min-w-0 items-center gap-3 rounded-xl border px-3.5 py-3 outline-none transition-colors hover:border-foreground/30 hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted">
                <w.icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{t(w.title)}</span>
                <span className="block truncate text-xs text-muted-foreground">{t(w.body)}</span>
              </span>
            </Link>
          ))}
        </div>
      </div>
      <Templates title={t('home.template')} className="mt-8" />
    </div>
  )
}
