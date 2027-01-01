import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Trash2, Loader2 } from 'lucide-react'
import { spaceRequest, type SpaceView, type SpaceProject } from '#/lib/spaces'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
type Variable = { key: string; branch: string; target: string }
type Config = { variables: Variable[]; settings: Record<string, string | number | null> }
export function SpaceConfig({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { i18n } = useTranslation()
  const t = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const { slug, role } = view.current!
  const canEdit = role === 'owner' || role === 'admin'
  const [id, setId] = useState(project?.id ?? view.projects[0]?.id)
  const [result, setResult] = useState<Config>()
  const [revision, reload] = useState(0)
  const [failed, fail] = useState(false)
  const [busy, save] = useState(false)
  const [target, pick] = useState('production')
  const [confirm, ask] = useState<Variable>()
  const preview = document.documentElement.dataset.previewMail === 'true'
  useEffect(() => {
    let current = true
    setResult(undefined)
    fail(false)
    ask(undefined)
    if (id)
      void spaceRequest<Config>('config', { slug, id, op: 'list' })
        .then((v) => {
          if (current) setResult(v)
        })
        .catch(() => {
          if (current) fail(true)
        })
    return () => {
      current = false
    }
  }, [id, slug, revision])
  async function send(op: string, values: object) {
    save(true)
    try {
      await spaceRequest('config', { slug, id, op, ...values })
      toast.success(t('已保存', 'Saved'))
      reload((n) => n + 1)
    } catch {
      toast.error(t('未能保存，请检查输入和权限。', 'Could not save. Check input and permissions.'))
    } finally {
      save(false)
    }
  }
  const targets: Record<string, string> = {
    production: t('生产', 'Production'),
    preview: t('预览', 'Preview'),
    development: t('开发', 'Development'),
  }
  const runtime = [
    ['install_command', t('安装命令', 'Install command')],
    ['build_command', t('构建命令', 'Build command')],
    ['output_directory', t('输出目录', 'Output directory')],
    ['memory_mb', t('内存上限 (MB)', 'Memory (MB)'), 128, 8192],
    ['copies', t('最大副本数', 'Maximum replicas'), 1, 64],
    ['max_duration_s', t('最长执行时间（秒）', 'Timeout (seconds)'), 1, 900],
  ] as const
  const card = 'space-y-4 rounded-xl bg-card p-5 shadow-card'
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{t('环境与构建', 'Environment and builds')}</h2>
        {!project && id && (
          <Select disabled={busy} value={id} onValueChange={setId}>
            <SelectTrigger aria-label={t('应用', 'App')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {view.projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {preview && (
        <p className="text-sm text-muted-foreground">
          {t(
            '本地预览仅记录变量名和配置，不保存变量值，也不会执行构建。',
            'Local preview keeps names and settings only. Values are discarded and builds are not run.',
          )}
        </p>
      )}
      {!id ? (
        <p>{t('请先创建应用。', 'Create an app first.')}</p>
      ) : failed ? (
        <Button variant="outline" onClick={() => reload((n) => n + 1)}>
          {t('重试', 'Retry')}
        </Button>
      ) : !result ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <div className="space-y-5" key={id + revision}>
          <section className={card}>
            <h2 className="font-medium">{t('环境变量', 'Environment variables')}</h2>
            {canEdit && (
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  void send('set', { ...Object.fromEntries(new FormData(e.currentTarget)), target })
                }}
              >
                <Input
                  name="key"
                  required
                  pattern="[A-Za-z_][A-Za-z0-9_]*"
                  placeholder="API_KEY"
                  aria-label={t('变量名', 'Key')}
                  className="min-w-32 flex-1 font-mono"
                />
                <Input
                  name="value"
                  type="password"
                  autoComplete="new-password"
                  maxLength={4096}
                  placeholder={t('变量值', 'Value')}
                  aria-label={t('变量值', 'Value')}
                  className="min-w-32 flex-1"
                />
                <Select value={target} onValueChange={pick}>
                  <SelectTrigger aria-label={t('环境', 'Environment')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(targets).map(([v, label]) => (
                      <SelectItem key={v} value={v}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {target === 'preview' && <Input className="w-36" name="branch" placeholder={t('分支（可选）', 'Branch (optional)')} />}
                <Button disabled={busy}>{t('保存变量', 'Save variable')}</Button>
              </form>
            )}
            {!result.variables.length && <p className="text-sm text-muted-foreground">{t('暂无环境变量', 'No environment variables')}</p>}
            {result.variables.map((v) => (
              <div key={[v.key, v.target, v.branch].join(':')} className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm">
                <code className="flex-1 break-all">{v.key}</code>
                <span>
                  {targets[v.target]} {v.branch}
                </span>
                {canEdit &&
                  (confirm === v ? (
                    <>
                      <Button
                        disabled={busy}
                        variant="destructive"
                        onClick={() => void send('remove', { key: v.key, target: v.target, branch: v.branch })}
                      >
                        {t('确认移除', 'Confirm removal')}
                      </Button>
                      <Button variant="ghost" onClick={() => ask(undefined)}>
                        {t('取消', 'Cancel')}
                      </Button>
                    </>
                  ) : (
                    <Button size="icon" variant="ghost" aria-label={t('移除', 'Remove') + ' ' + v.key} onClick={() => ask(v)}>
                      <Trash2 />
                    </Button>
                  ))}
              </div>
            ))}
          </section>
          <form
            className={card}
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              void send(
                'runtime',
                Object.fromEntries(runtime.map(([name, , min]) => [name, min ? (form.get(name) ? Number(form.get(name)) : null) : form.get(name)])),
              )
            }}
          >
            <h2 className="font-medium">{t('构建和运行时', 'Build and runtime')}</h2>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {runtime.map(([name, label, min, max]) => (
                <label className="space-y-2 text-sm" key={name}>
                  <span>{label}</span>
                  <Input
                    type={min ? 'number' : 'text'}
                    name={name}
                    min={min}
                    max={max}
                    defaultValue={result.settings[name] ?? ''}
                    disabled={!canEdit}
                    placeholder={t('使用默认值', 'Default')}
                  />
                </label>
              ))}
            </div>
            {canEdit && <Button disabled={busy}>{t('保存配置', 'Save settings')}</Button>}
          </form>
        </div>
      )}
    </div>
  )
}
