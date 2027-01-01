import { useState, type FormEvent } from 'react'
import { Globe, Loader2, Plus } from 'lucide-react'
import { useSpaceShell } from '#/lib/space-shell-context'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import { Button } from './ui/button'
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
export function NewProject({ view, compact = false, onCreated }: { view: SpaceView; compact?: boolean; onCreated?: () => void }) {
  const { refresh, lang } = useSpaceShell()
  const t = (zh: string, en: string) => (lang ? en : zh)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [problem, setProblem] = useState('')
  const [pending, setPending] = useState(false)
  const s = view.current!
  const navigate = useNavigate()
  const [github, fromGit] = useState(false)
  const [scan, setScan] = useState<CheckedSource | null>(null)
  const [build, setBuild] = useState(NO_BUILD_SETTINGS)
  const [environment, setEnvironment] = useState('')
  const [framework, setFramework] = useState(AUTO)
  function reset() {
    setProblem('')
    setEnvironment('')
    setBuild(NO_BUILD_SETTINGS)
    setFramework(AUTO)
    setScan(null)
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || (github && (!scan || !buildSettingsReady(build)))) return
    const fields = new FormData(event.currentTarget)
    const { values, skipped } = parseDotenv(String(fields.get('environment') ?? ''))
    if (skipped.length || Object.keys(values).some((k) => keyProblem(k)))
      return setProblem(t('请检查环境变量名称和格式。', 'Check environment names and format.'))
    fields.delete('environment')
    setPending(true)
    try {
      const result = await spaceRequest<{ id: string; linked?: boolean }>('project', {
        slug: s.slug,
        name,
        ...(github ? { ...Object.fromEntries(fields), ...scan, ...build, framework, environment: values, source: 'github' } : {}),
      })
      setEnvironment('')
      setOpen(false)
      setName('')
      onCreated?.()
      await refresh()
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
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (pending) return
        if (!value) setEnvironment('')
        setOpen(value)
        if (value) {
          reset()
          fromGit(false)
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size={compact ? 'icon-sm' : 'default'} variant={compact ? 'ghost' : 'default'} aria-label={create} title={create}>
          <Plus />
          {!compact && create}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <form className="space-y-5" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{create}</DialogTitle>
            <DialogDescription>{s.name}</DialogDescription>
          </DialogHeader>
          {view.canGrantRepositories && (
            <Tabs
              value={github ? 'github' : 'blank'}
              onValueChange={(v) => {
                reset()
                fromGit(v === 'github')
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
          {github && (
            <div className="grid gap-3">
              <SourceFields workspace={s} busy={pending} onChange={setScan} />
              {scan && (
                <>
                  <details className="space-y-3 rounded-lg border p-3 text-sm">
                    <summary className="cursor-pointer font-medium">
                      {t('框架、构建和环境变量（可选）', 'Framework, build and environment (optional)')}
                    </summary>
                    <FrameworkSelect found={scan.detected} value={framework} onChange={setFramework} className="sm:w-full" />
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
                  </details>
                  <p className="text-xs text-muted-foreground">
                    {t('创建时只关联仓库，不立即部署。', 'Creating an app links the repository without deploying it.')}
                  </p>
                </>
              )}
            </div>
          )}
          {problem && (
            <p role="alert" className="text-sm text-error">
              {problem}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={pending || !name.trim() || (github && (!scan || !buildSettingsReady(build)))}>
              {pending && <Loader2 className="animate-spin" />}
              {github ? t('创建并关联', 'Create and link') : create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
