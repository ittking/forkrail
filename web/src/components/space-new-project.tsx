import { useEffect, useState, type FormEvent } from 'react'
import { Database, GitBranch, Globe, Loader2, Lock, Plus } from 'lucide-react'
import { useSpaceShell } from '#/lib/space-shell-context'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import { cn } from '#/lib/utils'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from './ui/dialog'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { SourceFields, type CheckedSource } from './space-source-fields'
import { Tabs, TabsList, TabsTrigger } from './ui/tabs'
import { Textarea } from './ui/textarea'
import { FrameworkSelect } from './framework-select'
import { BuildSettingsSection, buildSettingsReady } from './build-settings'
import { parseDotenv, keyProblem } from './env-view'
import { AUTO } from '#/lib/presets'
import { NO_BUILD_SETTINGS } from '#/lib/build-settings'
import { GitHubRepoPicker, type GitHubPick } from './space-github-import'
import { GithubMark } from './logos'

function SelectedRepository({
  picked,
  disabled,
  onChange,
  t,
}: {
  picked: GitHubPick
  disabled: boolean
  onChange: () => void
  t: (zh: string, en: string) => string
}) {
  return (
    <section className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-muted/30 p-3.5">
      <div className="flex min-w-0 items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-card shadow-sm">
          <GithubMark className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="break-all text-sm leading-5 font-medium">{picked.repository}</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {picked.language && (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-primary/70" aria-hidden />
                {picked.language}
              </span>
            )}
            {picked.private && (
              <span className="inline-flex items-center gap-1">
                <Lock className="size-3" aria-hidden />
                {t('私有仓库', 'Private repository')}
              </span>
            )}
            <span className="inline-flex items-center gap-1">
              <GitBranch className="size-3" aria-hidden />
              {t('默认分支', 'Default branch')} {picked.branch}
            </span>
          </div>
          {picked.description && (
            <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{picked.description}</p>
          )}
        </div>
      </div>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onChange}>
        {t('更换仓库', 'Change repository')}
      </Button>
    </section>
  )
}

export function NewProject({ view, compact = false, onCreated }: { view: SpaceView; compact?: boolean; onCreated?: () => void }) {
  const { refresh, lang } = useSpaceShell()
  const t = (zh: string, en: string) => (lang ? en : zh)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  const [pending, setPending] = useState(false)
  const s = view.current!
  const navigate = useNavigate()
  const [github, setGithub] = useState(false)
  const [picked, setPicked] = useState<GitHubPick | null>(null)
  const [scan, setScan] = useState<CheckedSource | null>(null)
  const [build, setBuild] = useState(NO_BUILD_SETTINGS)
  const [environment, setEnvironment] = useState('')
  const [framework, setFramework] = useState(AUTO)
  const [postgres, setPostgres] = useState(false)
  const spaceId = s.id

  useEffect(() => {
    setOpen(false)
    setPicked(null)
    setProblem('')
    setEnvironment('')
    setBuild(NO_BUILD_SETTINGS)
    setFramework(AUTO)
    setScan(null)
    setPostgres(false)
  }, [spaceId])

  function reset() {
    setProblem('')
    setEnvironment('')
    setBuild(NO_BUILD_SETTINGS)
    setFramework(AUTO)
    setScan(null)
    setPostgres(false)
  }

  function clearSource() {
    setPicked(null)
    reset()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (github && !picked) return
    if (github && (!scan || !buildSettingsReady(build))) return
    const fields = new FormData(event.currentTarget)
    const { values, skipped } = parseDotenv(String(fields.get('environment') ?? ''))
    if (skipped.length || Object.keys(values).some((k) => keyProblem(k)))
      return setProblem(t('请检查环境变量名称和格式。', 'Check environment names and format.'))
    fields.delete('environment')
    setPending(true)
    try {
      const result = await spaceRequest<{ id: string; linked?: boolean; databaseError?: string }>('project', {
        slug: s.slug,
        name,
        ...(postgres ? { database: true } : {}),
        ...(github ? { ...Object.fromEntries(fields), ...scan, ...build, framework, environment: values, source: 'github' } : {}),
      })
      setEnvironment('')
      setOpen(false)
      setName('')
      setPicked(null)
      setPostgres(false)
      onCreated?.()
      await refresh()
      if (postgres) {
        if (result.databaseError) {
          toast.warning(
            result.databaseError === 'forbidden'
              ? t(
                  '应用已创建，但你没有创建内置 PostgreSQL 的权限。',
                  'The app was created, but you do not have permission to create built-in PostgreSQL.',
                )
              : t(
                  '应用已创建，但内置 PostgreSQL 未能完成创建与绑定。请在存储页重试。',
                  'The app was created, but built-in PostgreSQL could not be created and connected. Retry from Storage.',
                ),
          )
        } else {
          toast.success(
            t(
              '已创建并绑定生产与预览 PostgreSQL。',
              'PostgreSQL created and connected for production and preview.',
            ),
          )
        }
      }
      if (github) {
        if (!result.linked)
          toast.warning(
            t(
              '应用已创建，但配置或仓库关联未完成。请检查环境与构建设置后重新关联。',
              'The app was created, but setup was incomplete. Check build settings and reconnect the source.',
            ),
          )
        await navigate({ to: '/w/' + s.id + '/projects/' + result.id + '/git' })
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : ''
      setProblem(
        code === 'conflict'
          ? t('仓库已变化，请重新检测。', 'Source changed. Check the repository again.')
          : code === 'invalid_request'
            ? t('请检查目录、构建设置和环境变量大小。', 'Check the directory, build settings and variable sizes.')
            : code === 'project_taken'
              ? t('应用名或默认地址已被占用。', 'This app name or address is taken.')
              : code === 'invalid_name'
                ? t('请使用小写字母、数字和连字符，并缩短应用名。', 'Use a shorter name with lowercase letters, numbers and hyphens.')
                : t('无法创建应用，请检查权限。', 'Could not create the app. Check your access.'),
      )
    } finally {
      setPending(false)
    }
  }

  const create = t('新建应用', 'New app')
  const choosing = github && !picked
  const ready = !github || (!!picked && !!scan && buildSettingsReady(build))
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (pending) return
        if (!value) setEnvironment('')
        setOpen(value)
        if (value) {
          reset()
          setGithub(false)
          setPicked(null)
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size={compact ? 'icon-sm' : 'default'} variant={compact ? 'ghost' : 'default'} aria-label={create} title={create}>
          <Plus />
          {!compact && create}
        </Button>
      </DialogTrigger>
      <DialogContent
        className={cn('max-h-[90dvh] overflow-y-auto', github && 'sm:max-w-4xl')}
        showCloseButton={!pending}
      >
        <form className="space-y-5" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{create}</DialogTitle>
            <DialogDescription>{github && picked ? picked.repository : s.name}</DialogDescription>
          </DialogHeader>
          {view.canGrantRepositories && (
            <Tabs
              value={github ? 'github' : 'blank'}
              onValueChange={(value) => {
                if (pending) return
                clearSource()
                setGithub(value === 'github')
              }}
            >
              <TabsList className="w-full">
                <TabsTrigger disabled={pending} value="blank">
                  {t('空白应用', 'Blank app')}
                </TabsTrigger>
                <TabsTrigger disabled={pending} value="github">
                  {t('从 GitHub 导入', 'Import from GitHub')}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {choosing ? (
            <GitHubRepoPicker
              slug={s.slug}
              spaceId={s.id}
              busy={pending}
              onPick={(pick) => {
                reset()
                setPicked(pick)
                if (!name.trim()) {
                  const suggested = (pick.repository.split('/').pop() ?? '')
                    .toLowerCase()
                    .replace(/[^a-z0-9-]+/g, '-')
                    .replace(/^-+|-+$/g, '')
                    .slice(0, Math.max(1, Math.min(40, 62 - s.slug.length)))
                  if (suggested) setName(suggested)
                }
              }}
            />
          ) : (
            <>
              {github && picked && (
                <SelectedRepository picked={picked} disabled={pending} onChange={clearSource} t={t} />
              )}
              <label className="block space-y-2 text-sm">
                {t('应用名称', 'App name')}
                <Input
                  className="mt-2"
                  autoFocus
                  required
                  maxLength={40}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value.toLowerCase())
                    setProblem('')
                  }}
                  placeholder="api"
                />
              </label>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Globe className="size-4 shrink-0" />
                <span className="break-all">
                  {s.domain
                    ? (name || 'api') + '.' + s.domain
                    : document.documentElement.dataset.previewMail === 'true'
                      ? (name || 'api') + '-' + s.slug + '.' + view.appsDomain
                      : t('创建后自动分配', 'Assigned on creation') + ' · ' + view.appsDomain}
                </span>
              </div>
              {['owner', 'admin'].includes(s.role) && (
                <div className="flex items-start gap-2.5 rounded-xl border bg-muted/30 p-3.5">
                  <Checkbox
                    id="new-project-postgres"
                    checked={postgres}
                    onCheckedChange={(value) => {
                      setPostgres(value === true)
                      setProblem('')
                    }}
                    disabled={pending}
                    className="mt-0.5"
                    aria-describedby="new-project-postgres-hint"
                  />
                  <div className="grid gap-0.5">
                    <label htmlFor="new-project-postgres" className="flex items-center gap-1.5 text-sm font-medium">
                      <Database className="size-4" aria-hidden />
                      {t('自动创建内置 PostgreSQL', 'Create built-in PostgreSQL')}
                    </label>
                    <p id="new-project-postgres-hint" className="text-xs text-muted-foreground">
                      {t(
                        '分别创建生产与预览两个独立数据库，并写入对应环境的连接变量。',
                        'Create separate production and preview databases and add their connection variables to each environment.',
                      )}
                    </p>
                  </div>
                </div>
              )}
              {github && picked && (
                <div className="grid gap-3">
                  <SourceFields
                    key={picked.repository}
                    workspace={s}
                    fixed={{ repository: picked.repository, branch: picked.branch, tokenId: picked.tokenId }}
                    busy={pending}
                    onChange={setScan}
                  />
                  {scan && (
                    <section className="grid gap-4 rounded-xl border p-4 text-sm">
                      <FrameworkSelect
                        found={scan.detected}
                        value={framework}
                        onChange={setFramework}
                        className="sm:w-full"
                      />
                      <BuildSettingsSection
                        preset={framework === AUTO && scan.detected ? scan.detected : framework}
                        value={build}
                        onChange={setBuild}
                        disabled={pending}
                      />
                      <label className="grid gap-1.5">
                        {t('生产环境变量', 'Production environment variables')}
                        <Textarea
                          value={environment}
                          onChange={(e) => setEnvironment(e.target.value)}
                          name="environment"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="KEY=value"
                          maxLength={4096}
                        />
                      </label>
                      <p className="text-xs text-muted-foreground">
                        {t('创建时只关联仓库，不立即部署。', 'Creating an app links the repository without deploying it.')}
                      </p>
                    </section>
                  )}
                </div>
              )}
              {problem && (
                <p role="alert" className="text-sm text-error">
                  {problem}
                </p>
              )}
              <DialogFooter>
                <Button type="submit" disabled={pending || !name.trim() || !ready}>
                  {pending && <Loader2 className="animate-spin" />}
                  {github ? t('创建并关联', 'Create and link') : create}
                </Button>
              </DialogFooter>
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
