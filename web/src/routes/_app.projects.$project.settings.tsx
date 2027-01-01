import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { Suspense, useEffect, useState } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { Info, Loader2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'

import { openDeploymentAction, useDeploymentActions } from '#/components/actions'
import { CacheSettings } from '#/components/cache-view'
import { DeployHooksCard } from '#/components/deploy-hooks'
import { DrainsCard } from '#/components/drains-view'
import { useDomainChange } from '#/components/dialogs'
import { useProjectName } from '#/components/project-name'
import { BuildsOnGithubCard, GitRepositoryCard, RootDirectoryCard } from '#/components/git-repository'
import { useFunctionSave } from '#/components/function-save'
import { ServerResourceCards } from '#/components/server-resources'
import { FrameworkSelect } from '#/components/framework-select'
import { BuildSettingsFields, buildSettingsReady } from '#/components/build-settings'
import { BuiltWith, FrameworkMark, hasMark } from '#/components/logos'
import { ProtectionCards } from '#/components/protection'
import { DeploymentSettingsCards } from '#/components/retention'
import { Page, PageHeader, runtimeLabel } from '#/components/common'
import { SaveButton, SettingCard, SettingsNav } from '#/components/settings'
import { SkewProtectionCard } from '#/components/skew-protection'
import { KeepWarmCard } from '#/components/keep-warm-card'
import { DEFAULT_MEMORY_MB, FunctionMemoryCard } from '#/components/function-memory'
import { FunctionRegionsCard } from '#/components/function-regions'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { Switch } from '#/components/ui/switch'
import { deleteProject, q, renameProject, saveFunctionSettings } from '#/lib/api'
import { projectNameProblem } from '#/lib/git'
import { frameworkOf } from '#/lib/frameworks'
import { AUTO, PRESETS, presetName } from '#/lib/presets'
import { NO_BUILD_SETTINGS, cleanBuildSettings, type BuildSettings } from '#/lib/build-settings'
import { changesProjects, useRole } from '#/lib/roles'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import type { FunctionSettings } from '#/lib/data/types'
import { MAX_INFLIGHT, inflightLimit } from '#/lib/concurrency'
import { DASHBOARD_PROJECT, onServer } from '#/lib/place'
import { cn } from '#/lib/utils'
import { Bone, PageSkeleton, SettingsSkeleton } from '#/components/skeletons'

/** The page shows one section at a time, named in the address (`?section=git`). */
const SECTIONS = ['general', 'build', 'functions', 'git', 'deployments', 'protection', 'caches', 'drains', 'advanced'] as const
type Section = (typeof SECTIONS)[number]
const isSection = (v: unknown): v is Section => typeof v === 'string' && (SECTIONS as readonly string[]).includes(v)

export const Route = createFileRoute('/_app/projects/$project/settings')({
  // Caches can start its purge form with a tag or path picked from what's kept (Observability → Cache).
  validateSearch: (search: Record<string, unknown>): { section?: Section; tag?: string; path?: string } => {
    // Function regions were a section of their own: they're under Functions now.
    if (search.section === 'regions') return { section: 'functions' }
    if (!isSection(search.section) || search.section === 'general') return {}
    if (search.section !== 'caches') return { section: search.section }
    const picked = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 1024 ? v : undefined)
    return { section: 'caches', tag: picked(search.tag), path: picked(search.path) }
  },
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(q.settings(params.project))
    void context.queryClient.prefetchQuery(q.protection(params.project))
    void context.queryClient.prefetchQuery(q.deployHooks(params.project))
    void context.queryClient.prefetchQuery(q.retention(params.project))
  },
  pendingComponent: SettingsPending,
  component: SettingsPage,
})

/** forkrail's defaults, for a project that sets nothing. */
const DEFAULTS = { memoryMb: DEFAULT_MEMORY_MB, maxDurationS: 300, concurrent: true }

function SettingsPage() {
  const { t } = useTranslation()
  const { project } = Route.useParams()
  const { section: chosen, tag, path } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const { data } = useSuspenseQuery(q.settings(project))
  // Older links name a section by hash (`settings#git`): move it into the address the page reads.
  useEffect(() => {
    const hash = window.location.hash.slice(1)
    if (!chosen && isSection(hash)) void navigate({ search: hash === 'general' ? {} : { section: hash }, hash: '', replace: true })
  }, [chosen, navigate])
  if (!data) return null
  const p = data.project
  // A website with no function has no function settings.
  const site = p.runtime === 'static'
  const runtimeFramework = data.functions?.production?.framework
  const staticFramework = site && runtimeFramework && runtimeFramework !== 'Other' ? runtimeFramework : null
  const staticMark = frameworkOf(staticFramework)
  const fallbackRuntime = !site && runtimeLabel(p.runtime, runtimeFramework) === 'Go or Rust'

  const nav: { label: string; section: Section }[] = [
    { label: t('project.general'), section: 'general' },
    { label: t('project.build'), section: 'build' },
    // On a server an app is a running program, not a function.
    ...(site ? [] : [{ label: onServer ? t('project.resources') : t('project.functions'), section: 'functions' as const }]),
    // A server's own dashboard comes with each upgrade of forkrail, not from a repository.
    ...(onServer && project === DASHBOARD_PROJECT ? [] : [{ label: t('nav.git'), section: 'git' as const }]),
    { label: t('nav.deployments'), section: 'deployments' },
    { label: t('project.deploymentProtection'), section: 'protection' },
    { label: t('project.caches'), section: 'caches' },
    { label: t('project.drains'), section: 'drains' },
    { label: t('project.advanced'), section: 'advanced' },
  ]
  const section = nav.some((n) => n.section === chosen) ? chosen! : 'general'

  return (
    <Page>
      <PageHeader title={t('project.settings')} />
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10">
        <SettingsNav
          items={nav.map((n) => ({
            label: n.label,
            to: '/projects/$project/settings',
            params: { project },
            search: n.section === 'general' ? {} : { section: n.section },
            active: n.section === section,
          }))}
        />
        <div className="flex min-w-0 flex-col gap-6">
          {section === 'general' && (
            <>
              <ProjectNameCard
                key={`name:${p.title ?? ''}`}
                project={p.name}
                title={p.title}
                base={data.domains.find((d) => d.kind === 'forkrail' && d.name.startsWith(`${p.name}.`))?.name.slice(p.name.length + 1) ?? null}
              />

              <SettingCard
                title={t('project.runtime')}
                description={t('project.runtimeDetected')}
                hint={
                  site
                    ? onServer ? t('project.runtimeStaticServer') : t('project.runtimeStaticAws')
                    : t('project.runtimeVersion')
                }
              >
                <div className="flex flex-wrap items-center gap-3">
                  <Badge variant="outline" className="h-7 px-2.5 text-sm font-normal">
                    {site ? (
                      <span className="inline-flex items-center gap-1.5">
                        {staticMark && hasMark(staticMark) && <FrameworkMark framework={staticMark} className="size-3.5 shrink-0" />}
                        {staticFramework ? t('project.staticWithFramework', { framework: staticFramework }) : t('project.staticSite')}
                      </span>
                    ) : fallbackRuntime ? t('project.runtimeGoRust') : <BuiltWith runtime={p.runtime} framework={runtimeFramework} />}
                  </Badge>
                  <span className="font-mono text-xs text-muted-foreground">{p.entry}</span>
                </div>
              </SettingCard>

              <RootDirectoryCard key={`root:${p.git?.repo ?? ''}:${p.git?.root ?? ''}`} project={project} git={p.git ?? null} />
            </>
          )}

          {section === 'build' && data.functions && (
            <>
              <BuildCards key={`build:${data.functions.framework ?? ''}`} project={project} f={data.functions} />
              <BuildOutputCard key={`output:${JSON.stringify(data.functions.build ?? null)}`} project={project} f={data.functions} />
            </>
          )}

          {section === 'functions' &&
            data.functions &&
            !site &&
            (data.functions.server ? (
              <ServerResourceCards key={JSON.stringify(data.functions.server)} project={project} f={data.functions} server={data.functions.server} runtime={p.runtime} />
            ) : (
              <FunctionCards project={project} f={data.functions} regions={data.project.regions} />
            ))}

          {section === 'git' && (
            <>
              <GitRepositoryCard key={`git:${p.git?.repo ?? ''}:${p.git?.branch ?? ''}`} project={project} git={p.git ?? null} now={data.now} />
              {p.git && data.workflow && <BuildsOnGithubCard key={`builds:${!!p.git.buildsOnGithub}`} project={project} git={p.git} workflow={data.workflow} />}
              <DeployHooksCard key={`hooks:${p.git?.branch ?? ''}`} project={project} productionBranch={p.git?.branch ?? null} />
            </>
          )}

          {section === 'deployments' && (
            <Suspense fallback={<SettingsSkeleton cards={3} />}>
              <DeploymentSettingsCards project={project} />
            </Suspense>
          )}

          {section === 'protection' && (
            <Suspense fallback={<SettingsSkeleton cards={2} />}>
              <ProtectionCards project={project} />
            </Suspense>
          )}

          {section === 'caches' && <CacheSettings key={`${tag ?? ''}:${path ?? ''}`} project={project} next={data.functions?.production?.framework === 'Next.js'} pick={tag ? { mode: 'tag', value: tag } : path ? { mode: 'path', value: path } : null} />}

          {section === 'drains' && <DrainsCard project={project} />}

          {section === 'advanced' && (
            <>
              {data.functions && <SkewProtectionCard key={`skew:${JSON.stringify(data.functions.skew)}`} project={project} s={data.functions.skew} />}
              <DeleteProjectCard project={p.name} />
            </>
          )}
        </div>
      </div>
    </Page>
  )
}

/**
 * The name the project is shown by. Only that changes: its id stays in its
 * addresses (`<id>.<base>`, its deployments' and its branches'), in the
 * dashboard's own addresses and in everything stored of it. `base`: the
 * install's domain, from the project's built-in one, for offering
 * `<name>.<base>` as a domain too. Members' and owners'.
 */
function ProjectNameCard({ project, title, base }: { project: string; title?: string; base: string | null }) {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const client = useQueryClient()
  const navigate = useNavigate()
  const addDomain = useDomainChange()
  const allowed = changesProjects(role)
  // The titles' answer once it's in, which a rename sets at once; the settings' own until then.
  const current = useProjectName(project, title)
  const [name, setName] = useState(current)
  const [alsoDomain, setAlsoDomain] = useState(false)
  const [saving, setSaving] = useState(false)
  const ids = (useQuery(q.projectNames()).data ?? []).map((x) => x.name)
  const titles = useQuery(q.projectTitles()).data ?? {}
  const typed = name.trim()
  // Every other project's id and display name; its own id is how its original name is given back.
  const taken = [...ids.filter((id) => id !== project), ...Object.entries(titles).flatMap(([id, t]) => (id === project ? [] : [t]))]
  const problem = typed === project ? null : typed ? projectNameProblem(typed, taken) : t('project.nameRequired')
  const problemText = problem && (typed === '' ? problem
    : problem.startsWith('Lowercase letters') ? t('project.nameInvalid')
    : problem.startsWith('It ends') ? t('project.nameDeploymentSuffix')
    : problem.startsWith('It holds') ? t('project.nameBranchSuffix')
    : problem.startsWith('A project named') ? t('project.nameTaken', { name: typed })
    : t('project.nameReserved', { name: typed }))
  const dirty = typed !== current
  // `<name>.<base>` is offered with a new name only, and not for the id, whose address it is already.
  const host = base && dirty && typed !== project && !problem ? `${typed}.${base}` : null

  const save = async (to: string, withDomain: boolean) => {
    setSaving(true)
    try {
      const r = await renameProject({ data: { project, name: to } })
      if (!r.ok) {
        toast.error(t('project.nameFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      const shown = r.result.name
      // Shown at once wherever the project is named. What the pages read again comes a moment
      // later: another server may hold the project's file from before the change for 2 seconds.
      client.setQueryData(q.projectTitles().queryKey, (old) => {
        const next = { ...(old ?? {}) }
        if (shown === project) delete next[project]
        else next[project] = shown
        return next
      })
      setTimeout(() => {
        for (const key of ['project-titles', 'project', 'settings', 'overview']) void client.invalidateQueries({ queryKey: [key] })
      }, 2_500)
      setName(shown)
      setAlsoDomain(false)
      toast.success(shown === project ? t('project.nameResetDone', { previous: r.result.previous }) : t('project.nameSaved', { previous: r.result.previous, name: shown }), {
        description: t('project.nameAddress', { address: base ? `${project}.${base}` : project }),
      })
      // The rename stands whatever happens here; a refused domain is toasted on its own.
      if (withDomain && shown !== project && base) {
        const added = await addDomain({ op: 'add', domain: `${shown}.${base}`, project }, t('project.domainAddFailed', { name: shown, base: base }))
        if (added) {
          toast.success(t('project.domainAdded', { domain: added.name }), {
            description: t('project.domainAddedHint'),
            action: { label: t('nav.domains'), onClick: () => void navigate({ to: '/projects/$project/domains', params: { project } }) },
          })
        }
      }
    } catch (e) {
      toast.error(t('project.nameFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  const ready = allowed && dirty && !problem && !saving
  return (
    <SettingCard
      title={t('project.projectName')}
      description={t('project.projectNameDesc')}
      hint={
        allowed ? (
          <>
            {t('project.nameIdHint', { id: project })}
            {title && (
              <>
                {' '}
                <button type="button" className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-50" disabled={saving} onClick={() => void save(project, false)}>
                  {t('project.nameReset')}
                </button>
              </>
            )}
          </>
        ) : (
          t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })
        )
      }
      action={allowed ? <SaveButton busy={saving} dirty={dirty && !problem} onClick={() => void save(typed, alsoDomain)} /> : undefined}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) void save(typed, alsoDomain)
        }}
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value.toLowerCase())}
          disabled={!allowed || saving}
          className="max-w-sm"
          aria-label={t('project.projectName')}
          aria-invalid={dirty && !!problem}
          aria-describedby="project-name-problem"
          autoComplete="off"
          spellCheck={false}
          maxLength={40}
        />
        {dirty && problem && (
          <p id="project-name-problem" className="mt-2 text-xs text-error">
            {problemText}
          </p>
        )}
        {allowed && host && (
          <label className="mt-3 flex w-fit items-center gap-2 text-xs text-muted-foreground">
            <Checkbox checked={alsoDomain} onCheckedChange={(v) => setAlsoDomain(v === true)} disabled={saving} />
            <span>
              {t('project.nameAlsoDomain', { host })}
            </span>
          </label>
        )}
      </form>
    </SettingCard>
  )
}

/** Delete the project: its name typed again, then everything of it goes. Members' and owners'. */
function DeleteProjectCard({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const client = useQueryClient()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [working, setWorking] = useState(false)
  const dashboard = project === DASHBOARD_PROJECT
  const allowed = changesProjects(role)
  const shown = useProjectName(project)
  const close = () => {
    if (working) return
    setOpen(false)
    setTyped('')
  }
  const run = async () => {
    setWorking(true)
    try {
      const r = await deleteProject({ data: { project, confirm: typed } })
      if (!r.ok) {
        toast.error(t('project.deleteFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      const d = r.deleted
      toast.success(t('project.projectDeleted', { name: shown }), {
        description: t('project.deleteSummary', { deployments: d.deployments, domains: d.domains.length, variables: d.env_vars }),
      })
      await navigate({ to: '/' })
      client.removeQueries({ predicate: (query) => JSON.stringify(query.queryKey).includes(`"${project}"`) })
      void client.invalidateQueries()
    } catch (e) {
      toast.error(t('project.deleteFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setWorking(false)
    }
  }
  return (
    <>
      <SettingCard
        danger
        title={t('project.deleteProject')}
        description={onServer ? t('project.deleteServerDesc', { name: shown }) : t('project.deleteAwsDesc', { name: shown })}
        hint={dashboard ? t('project.deleteDashboard') : !allowed ? t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') }) : t('project.irreversible')}
        action={
          <Button variant="destructive" size="sm" disabled={dashboard || !allowed} onClick={() => setOpen(true)}>
            {t('project.deleteProject')}
          </Button>
        }
      />
      <Dialog open={open} onOpenChange={(v) => !v && close()}>
        <DialogContent className="sm:max-w-lg" showCloseButton={!working}>
          <DialogHeader>
            <DialogTitle>{t('project.deleteNamed', { name: shown })}</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>{onServer ? t('project.deleteServerConfirm', { name: shown }) : t('project.deleteAwsConfirm', { name: shown })}</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (typed === project && !working) void run()
            }}
          >
            <label className="text-sm" htmlFor="delete-confirm">
              {t('project.deleteType', { project })}
            </label>
            <Input id="delete-confirm" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} disabled={working} autoFocus />
            <DialogFooter className="mt-4">
              <Button type="button" variant="outline" onClick={close} disabled={working}>
                {t('project.cancel')}
              </Button>
              <Button type="submit" variant="destructive" disabled={typed !== project || working}>
                {working ? (
                  <>
                    <Loader2 className="animate-spin" />
                    {t('project.deleting')}
                  </>
                ) : (
                  t('project.deleteProject')
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** The framework preset: found from the project's files, or chosen; vercel.json's `framework` wins. */
function BuildCards({ project, f }: { project: string; f: FunctionSettings }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const role = useRole()
  const { data: list } = useQuery(q.deployments(project))
  const production = list?.deployments.find((d) => d.current)
  const saved = f.framework ?? AUTO
  // What production's build found, as a preset: shown in place of "detect automatically".
  const found = f.production?.framework && f.production.framework !== 'Other' ? f.production.framework : null
  const detected = found ? (PRESETS.find((p) => p.name === found)?.slug ?? null) : null
  const initial = saved === AUTO ? (detected ?? AUTO) : saved
  const [framework, setFramework] = useState(initial)
  const [saving, setSaving] = useState(false)

  const save = async (to: string = framework) => {
    setSaving(true)
    // The preset found stays found (null), so a change in the project's files is followed.
    const change = { framework: to === AUTO || (saved === AUTO && to === detected) ? null : to }
    try {
      const r = await saveFunctionSettings({ data: { project, ...change } })
      if (!r.ok) {
        toast.error(t('project.frameworkFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      client.setQueryData(q.settings(project).queryKey, (old) => (old ? { ...old, functions: old.functions && { ...old.functions, ...change } } : old))
      void client.invalidateQueries({ queryKey: ['settings', project] })
      if (change.framework === null) setFramework(detected ?? AUTO)
      toast.success(t('project.frameworkSaved'), {
        description: t('project.frameworkNext'),
        action: production ? { label: t('project.redeployProduction'), onClick: () => openDeploymentAction('redeploy', production) } : undefined,
        // With a button it stays long enough to be read and clicked.
        duration: production ? 12_000 : undefined,
      })
    } catch (e) {
      toast.error(t('project.frameworkFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  const runtime = production && runtimeLabel(production.runtime, f.production?.framework)
  const built = production
    ? t('project.frameworkBuilt', { runtime: production.runtime === 'static' ? (found ? t('project.staticWithFramework', { framework: found }) : t('project.staticSite')) : [found, runtime === 'Go or Rust' ? t('project.runtimeGoRust') : runtime].filter(Boolean).join(', ') })
    : t('project.noProduction')
  const hint =
    saved === AUTO ? (
      <span className="inline-flex items-start gap-1.5">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        <span>
          {detected ? t('project.frameworkDetectedFrom', { deployment: f.production?.id }) : `${built} `}
          {t('project.frameworkRepeat')}
        </span>
      </span>
    ) : (
      <>
        {t('project.frameworkSetTo', { preset: presetName(saved) })} {built}{' '}
        {changesProjects(role) && (
          <button type="button" className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-50" disabled={saving} onClick={() => void save(AUTO)}>
            {t('project.frameworkRedetect')}
          </button>
        )}
      </>
    )
  return (
    <SettingCard
      title={t('project.frameworkPreset')}
      description={
        <>
          {t('project.frameworkDescription')}
        </>
      }
      hint={hint}
      action={changesProjects(role) ? <SaveButton busy={saving} dirty={framework !== initial} onClick={() => void save()} /> : undefined}
    >
      <FrameworkSelect value={framework} onChange={setFramework} auto={detected ? null : production ? t('project.frameworkDetectEach') : t('project.frameworkDetectFirst')} />
    </SettingCard>
  )
}

/**
 * Build and Output Settings: the build command, output folder and install command,
 * each the framework preset's own until overridden, as Vercel's. A vercel.json
 * key of the same name wins over each.
 */
function BuildOutputCard({ project, f }: { project: string; f: FunctionSettings }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const role = useRole()
  const { data: list } = useQuery(q.deployments(project))
  const production = list?.deployments.find((d) => d.current)
  const saved = f.build ?? NO_BUILD_SETTINGS
  const [build, setBuild] = useState<BuildSettings>(saved)
  const [saving, setSaving] = useState(false)
  // The placeholders follow the preset chosen, else the one production was built with.
  const found = f.production?.framework && f.production.framework !== 'Other' ? (PRESETS.find((p) => p.name === f.production?.framework)?.slug ?? null) : null
  const preset = f.framework ?? found ?? AUTO
  const dirty = JSON.stringify(cleanBuildSettings(build)) !== JSON.stringify(saved)
  const allowed = changesProjects(role)

  const save = async () => {
    setSaving(true)
    const next = cleanBuildSettings(build)
    try {
      const r = await saveFunctionSettings({ data: { project, build: next } })
      if (!r.ok) {
        toast.error(t('project.buildFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      client.setQueryData(q.settings(project).queryKey, (old) => (old ? { ...old, functions: old.functions && { ...old.functions, build: next } } : old))
      void client.invalidateQueries({ queryKey: ['settings', project] })
      toast.success(t('project.buildSaved'), {
        description: t('project.buildNext'),
        action: production ? { label: t('project.redeployProduction'), onClick: () => openDeploymentAction('redeploy', production) } : undefined,
        duration: production ? 12_000 : undefined,
      })
    } catch (e) {
      toast.error(t('project.buildFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingCard
      id="build-output"
      title={t('project.buildOutputTitle')}
      description={
        <>
          {t('project.buildOutputDesc')}
        </>
      }
      hint={allowed ? t('project.nextDeployApplies') : t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })}
      action={allowed ? <SaveButton busy={saving} dirty={dirty && buildSettingsReady(build)} onClick={() => void save()} /> : undefined}
    >
      <BuildSettingsFields value={build} onChange={setBuild} preset={preset} disabled={!allowed || saving} idPrefix="settings-build" />
    </SettingCard>
  )
}

/** Memory, maxDuration and concurrent compute: the project's own, saved through the control function. A server has its own (`ServerResourceCards`). */
function FunctionCards({ project, f, regions }: { project: string; f: FunctionSettings; regions: string[] }) {
  const { t } = useTranslation()
  const { data: list } = useQuery(q.deployments(project))
  const production = list?.deployments.find((d) => d.current)
  const actions = useDeploymentActions()
  const [maxDuration, setMaxDuration] = useState(f.maxDurationS === null ? '' : String(f.maxDurationS))
  // On is the default: a project that turns it back on follows the default again (null).
  const [concurrent, setConcurrent] = useState(f.concurrent ?? DEFAULTS.concurrent)
  // Requests per instance with it on: empty is the routers' default.
  const [maxInflight, setMaxInflight] = useState(f.maxInflight == null ? '' : String(f.maxInflight))
  const { save, saving } = useFunctionSave(project, production)

  // What the next deployment gets: production's vercel.json, else the project's setting, else the default;
  // at least what a function in its vercel.json asks for.
  const floor = f.pinned.floor
  const next = {
    memoryMb: Math.max(f.pinned.memoryMb ?? f.memoryMb ?? DEFAULTS.memoryMb, floor?.memoryMb ?? 0),
    maxDurationS: Math.max(f.pinned.maxDurationS ?? f.maxDurationS ?? DEFAULTS.maxDurationS, floor?.maxDurationS ?? 0),
    concurrent: f.pinned.concurrent ?? f.concurrent ?? DEFAULTS.concurrent,
  }
  const prod = f.production
  const differs = prod && (prod.memoryMb !== next.memoryMb || prod.maxDurationS !== next.maxDurationS || prod.concurrent !== next.concurrent)
  const duration = maxDuration === '' ? null : Number(maxDuration)
  const durationValid = duration === null || (Number.isInteger(duration) && duration >= 1 && duration <= 900)
  // Requests per instance: shown only once concurrent compute is saved as on (and the switch still is), by a server that knows it.
  const savedConcurrent = f.concurrent ?? DEFAULTS.concurrent
  const showInflight = f.maxInflight !== undefined && savedConcurrent && concurrent
  // Offered by memory, about one request per 50 MB: what runs now (production), else what the next deployment gets.
  const inflightMemoryMb = prod?.memoryMb ?? next.memoryMb
  const inflightMax = inflightLimit(inflightMemoryMb)
  const inflight = maxInflight === '' ? null : Number(maxInflight)
  const inflightValid = inflight === null || (Number.isInteger(inflight) && inflight >= MAX_INFLIGHT.MIN && inflight <= inflightMax)
  const concurrentDirty = concurrent !== savedConcurrent
  const inflightDirty = showInflight && inflight !== (f.maxInflight ?? null)
  const concurrentChange = {
    ...(concurrentDirty ? { concurrent: concurrent ? null : false } : {}),
    ...(inflightDirty && inflightValid ? { maxInflight: inflight } : {}),
  }
  const runs = (what: string, value: string) => (prod ? t('project.productionRuns', { value: value }) : t('project.noProduction')) + (what ? ` ${what}` : '')
  const pinnedNote = (value: number | boolean | null, shown: string) => (value === null ? '' : t('project.productionPinned', { value: shown }))

  return (
    <>
      <p className="text-sm text-muted-foreground">{t('project.functionSettingsHint')}</p>
      {differs && production && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-signal-line bg-signal-soft px-5 py-3.5 text-sm">
          <p className="min-w-0">
            {t('project.functionDiff', { memory: prod.memoryMb, seconds: prod.maxDurationS, mode: prod.concurrent ? t('project.concurrentMode') : t('project.singleMode'), nextMemory: next.memoryMb, nextSeconds: next.maxDurationS, nextMode: next.concurrent ? t('project.concurrentMode') : t('project.singleMode') })}
          </p>
          <Button size="sm" variant="outline" onClick={() => actions.open('redeploy', production)}>
            <RotateCcw />
            {t('project.redeployProduction')}
          </Button>
        </div>
      )}

      <FunctionMemoryCard f={f} production={prod} busy={saving === 'Memory'} onSave={(memoryMb) => void save('Memory', { memoryMb })} />

      <SettingCard
        title={t('project.maxDuration')}
        description={t('project.maxDurationDesc')}
        hint={durationValid ? pinnedNote(f.pinned.maxDurationS, `${f.pinned.maxDurationS} s`) || runs(t('project.maxDurationMax'), `${prod?.maxDurationS} s`) : t('project.maxDurationRange')}
        action={
          <SaveButton
            busy={saving === 'Max duration'}
            dirty={durationValid && duration !== f.maxDurationS}
            onClick={() => save('Max duration', { maxDurationS: duration })}
          />
        }
      >
        <InputGroup className="max-w-56">
          <InputGroupInput
            value={maxDuration}
            onChange={(e) => setMaxDuration(e.target.value.replace(/\D/g, '').slice(0, 3))}
            inputMode="numeric"
            placeholder={t('project.defaultValue', { value: DEFAULTS.maxDurationS })}
            aria-label={t('project.maxDurationLabel')}
            aria-invalid={!durationValid}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>{t('project.seconds')}</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      </SettingCard>

      <SettingCard
        title={t('project.concurrentCompute')}
        description={t('project.concurrentDesc')}
        hint={pinnedNote(f.pinned.concurrent, `"fluid": ${f.pinned.concurrent}`) || t('project.concurrentSavings')}
        action={
          <SaveButton
            busy={saving === 'Concurrent compute'}
            dirty={(concurrentDirty || inflightDirty) && (!inflightDirty || inflightValid)}
            onClick={() => save('Concurrent compute', concurrentChange)}
          />
        }
      >
        <div className="flex flex-col gap-4">
          <label className="flex items-center gap-2.5 text-sm font-medium">
            <Switch checked={concurrent} onCheckedChange={setConcurrent} aria-label={t('project.concurrentCompute')} />
            {concurrent ? t('project.on') : t('project.concurrentOff')}
          </label>
          {!concurrent && <p className="-mt-2 text-xs text-muted-foreground">{t('project.concurrentOffHint')}</p>}
          {showInflight && (
            <div className="flex flex-col gap-2">
              <label htmlFor="max-inflight" className="text-xs font-medium text-muted-foreground">
                {t('project.concurrentMaxRequests')}
              </label>
              <InputGroup className="max-w-56">
                <InputGroupInput
                  id="max-inflight"
                  value={maxInflight}
                  onChange={(e) => setMaxInflight(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  inputMode="numeric"
                  placeholder={t('project.defaultValue', { value: MAX_INFLIGHT.DEFAULT })}
                  aria-invalid={!inflightValid}
                  aria-describedby="max-inflight-hint"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText>{t('project.concurrentAtOnce')}</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
              <p id="max-inflight-hint" className={cn('text-xs', inflightValid ? 'text-muted-foreground' : 'text-destructive')}>
                {inflightValid ? t('project.inflightRecommended', { memory: inflightMemoryMb, max: inflightMax }) : t('project.inflightInvalid', { min: MAX_INFLIGHT.MIN, max: inflightMax, memory: inflightMemoryMb })} {inflightMax < MAX_INFLIGHT.MAX && t('project.inflightMore', { max: MAX_INFLIGHT.MAX })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t('project.concurrentMaxHint')}
              </p>
            </div>
          )}
        </div>
      </SettingCard>

      {f.regions && <FunctionRegionsCard project={project} r={f.regions} />}
      <KeepWarmCard project={project} f={f} regions={regions} memoryMb={prod?.memoryMb ?? next.memoryMb} />
      {actions.dialogs}
    </>
  )
}

function SettingsPending() {
  const { t } = useTranslation()
  return (
    <PageSkeleton title={t('project.settings')}>
      <div className="grid gap-6 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10">
        <div className="hidden flex-col gap-3 pt-2 md:flex">
          {['w-20', 'w-24', 'w-16', 'w-28'].map((w) => (
            <Bone key={w} className={w} />
          ))}
        </div>
        <SettingsSkeleton cards={3} />
      </div>
    </PageSkeleton>
  )
}
