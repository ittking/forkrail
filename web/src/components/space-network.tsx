import { useEffect, useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Plus, RotateCcw, Trash2 } from 'lucide-react'
import type { SpaceProject, SpaceView } from '#/lib/spaces'
import { spaceRequest } from '#/lib/spaces'
import type { NetworkRule, NetworkView } from '#/server/space-network'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { PageHeader, Panel, PanelHeader } from './common'

const labels = {
  en: {
    title: 'Network',
    subtitle: 'Manage network settings for each app.',
    project: 'App',
    pick: 'Choose an app',
    none: 'There are no apps in this workspace yet.',
    preview: 'Preview only',
    previewHelp: 'Changes are simulated. They do not affect traffic or clear a live cache.',
    unavailable: 'Network control is currently unavailable for this app.',
    loading: 'Loading network settings…',
    retry: 'Reload',
    saved: 'Preview settings updated.',
    liveSaved: 'Request completed.',
    liveHelp: 'Rule edits are saved as drafts. Publish a draft to apply it to app traffic.',
    liveCdn: 'Invalidate the selected app’s response cache across production and previews.',
    liveCache: 'Invalidate responses tagged by Next.js for a path across production and previews.',
    livePurge: 'Invalidate path cache',
    wholePurge: 'Invalidate app cache',
    confirmPurge: 'Confirm cache invalidation',
    cancel: 'Cancel',
    lastLivePurge: 'Latest cache invalidation',
    allPaths: 'Entire app',
    draft: 'Draft',
    publish: 'Publish draft',
    publishHelp: 'Publishing applies every change in this draft, including changes made elsewhere.',
    omitted: 'Some existing rules use options outside this editor or exceed its display limit.',
    bypass: 'Bypass custom rules',
    liveFirewall: 'Block requests to an exact path or bypass the remaining custom firewall rules.',
    liveRedirect: 'Temporarily redirect an exact path to a local path or HTTPS URL (307).',
    firewallOn: 'Stage enabling custom rules',
    firewallOff: 'Stage disabling custom rules',
    forbidden: 'You don’t have permission to change these settings.',
    not_found: 'This app or rule is no longer available.',
    invalid_request: 'Check the values and try again.',
    conflict: 'The settings changed, the path already exists, or the rule limit was reached. Reload and try again.',
    failed: 'The request failed. Try again.',
    readonly: 'You can view these settings.',
    firewall: 'Firewall',
    cdn: 'CDN',
    redirects: 'Redirects',
    cache: 'Cache',
    routing: 'Routing rules',
    cdnHelp: 'Simulate enabling CDN delivery for this app.',
    cacheHelp: 'Simulate caching responses and clearing a path.',
    firewallHelp: 'Allow or block requests to an exact path.',
    redirectHelp: 'Redirect an exact path to a local path or HTTPS URL.',
    routingHelp: 'Rewrite an exact path to another path in this app.',
    empty: 'No rules yet.',
    path: 'Path',
    destination: 'Destination',
    action: 'Action',
    allow: 'Allow',
    block: 'Block',
    add: 'Add rule',
    remove: 'Remove rule',
    enable: 'Enable',
    disable: 'Disable',
    enabled: 'Enabled',
    disabled: 'Disabled',
    purge: 'Simulate cache purge',
    lastPurge: 'Last simulated purge',
  },
  'zh-CN': {
    title: '网络',
    subtitle: '按应用管理网络设置。',
    project: '应用',
    pick: '选择应用',
    none: '这个工作空间还没有应用。',
    preview: '仅预览',
    previewHelp: '所有更改均为模拟，不会影响实际流量或清理线上缓存。',
    unavailable: '此应用的网络设置暂不可用。',
    loading: '正在加载网络设置…',
    retry: '重新加载',
    saved: '预览设置已更新。',
    liveSaved: '操作已完成。',
    liveHelp: '规则更改会保存为草稿。发布草稿后才会对应用流量生效。',
    liveCdn: '清除所选应用在生产和预览环境中的响应缓存。',
    liveCache: '将生产环境和预览环境中带有指定路径 Next.js 标签的响应缓存标记为失效。',
    livePurge: '使路径缓存失效',
    wholePurge: '使应用缓存失效',
    confirmPurge: '确认使缓存失效',
    cancel: '取消',
    lastLivePurge: '最近一次缓存失效',
    allPaths: '整个应用',
    draft: '草稿',
    publish: '发布草稿',
    publishHelp: '发布将应用草稿中的全部更改，包括从其他地方添加的更改。',
    omitted: '部分现有规则使用此编辑器不支持的选项，或已超出显示上限。',
    bypass: '跳过自定义规则',
    liveFirewall: '阻止对指定路径的请求，或跳过其余自定义防火墙规则。',
    liveRedirect: '将指定路径临时重定向到站内路径或 HTTPS 网址（307）。',
    firewallOn: '将启用自定义规则保存为草稿',
    firewallOff: '将停用自定义规则保存为草稿',
    forbidden: '你没有权限更改这些设置。',
    not_found: '此应用或规则已不存在。',
    invalid_request: '请检查输入后重试。',
    conflict: '配置已更改、路径已存在或规则已达上限。请重新加载后重试。',
    failed: '请求失败，请重试。',
    readonly: '你可以查看这些设置。',
    firewall: '防火墙',
    cdn: 'CDN',
    redirects: '重定向',
    cache: '缓存',
    routing: '路由规则',
    cdnHelp: '模拟为此应用启用 CDN 分发。',
    cacheHelp: '模拟缓存响应和清理指定路径。',
    firewallHelp: '允许或阻止对指定路径的请求。',
    redirectHelp: '将指定路径重定向到站内路径或 HTTPS 网址。',
    routingHelp: '将指定路径重写到此应用中的另一个路径。',
    empty: '暂无规则。',
    path: '路径',
    destination: '目标',
    action: '操作',
    allow: '允许',
    block: '阻止',
    add: '添加规则',
    remove: '移除规则',
    enable: '启用',
    disable: '停用',
    enabled: '已启用',
    disabled: '已停用',
    purge: '模拟清理缓存',
    lastPurge: '最近一次模拟清理',
  },
}

function useWords() {
  const { i18n } = useTranslation()
  return labels[i18n.language?.startsWith('zh') ? 'zh-CN' : 'en']
}

function errorOf(error: unknown, text: ReturnType<typeof useWords>) {
  switch (error instanceof Error ? error.message : '') {
    case 'forbidden':
      return text.forbidden
    case 'not_found':
      return text.not_found
    case 'invalid_request':
      return text.invalid_request
    case 'conflict':
      return text.conflict
    case 'unavailable':
      return text.unavailable
    default:
      return text.failed
  }
}

export function SpaceNetwork({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const text = useWords()
  const control = useId()
  const [selected, setSelected] = useState('')
  const current = view.current
  const candidate = project?.id ?? selected
  const id = view.projects.find((p) => p.id === candidate)?.id
  if (!current) return null
  return (
    <section>
      {!project && <PageHeader title={text.title} description={text.subtitle} />}
      <div className="flex flex-col gap-4">
        {!project && view.projects.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor={control} className="text-sm font-medium">
              {text.project}
            </label>
            <Select value={id ?? ''} onValueChange={setSelected}>
              <SelectTrigger id={control} className="w-56">
                <SelectValue placeholder={text.pick} />
              </SelectTrigger>
              <SelectContent>
                {view.projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {project && !id ? (
          <p className="text-sm text-muted-foreground">{text.not_found}</p>
        ) : (
          <NetworkConfig key={current.id + ':' + (id ?? '')} slug={current.slug} id={id} empty={!view.projects.length} />
        )}
      </div>
    </section>
  )
}

function NetworkConfig({ slug, id, empty }: { slug: string; id: string | undefined; empty: boolean }) {
  const text = useWords()
  const [snapshot, setSnapshot] = useState<NetworkView | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [purgePath, setPurgePath] = useState('/')
  const [confirmPurge, setConfirmPurge] = useState(false)
  useEffect(() => {
    let active = true
    setError(null)
    setSaved(false)
    setSnapshot(null)
    void spaceRequest<NetworkView>('network', { slug, id, op: 'read' }).then(
      (result) => {
        if (active) setSnapshot(result)
      },
      (issue: unknown) => {
        if (active) setError(issue)
      },
    )
    return () => {
      active = false
    }
  }, [slug, id, retry])
  const settings = snapshot?.settings

  async function change(fields: Record<string, unknown>) {
    if (busy || !id || !settings) return false
    setBusy(true)
    setError(null)
    setSaved(false)
    try {
      const result = await spaceRequest<NetworkView>('network', {
        version: settings.version,
        ...fields,
        slug,
        id,
      })
      setSnapshot(result)
      setSaved(true)
      return true
    } catch (issue) {
      setError(issue)
      return false
    } finally {
      setBusy(false)
    }
  }

  const errorPanel = error ? (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/25 px-4 py-2 text-sm">
      <p role="alert" className="text-destructive">
        {errorOf(error, text)}
      </p>
      <Button type="button" size="sm" variant="outline" onClick={() => setRetry((n) => n + 1)} disabled={busy}>
        <RotateCcw />
        {text.retry}
      </Button>
    </div>
  ) : null
  if (!snapshot)
    return (
      errorPanel ?? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {text.loading}
        </p>
      )
    )
  const preview = snapshot.mode === 'preview'
  return (
    <>
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        {preview && <Badge variant="secondary">{text.preview}</Badge>}
        {preview ? text.previewHelp : text.liveHelp}
      </p>
      {errorPanel}
      {saved && (
        <p role="status" className="text-sm text-muted-foreground">
          {preview ? text.saved : text.liveSaved}
        </p>
      )}
      {!settings ? (
        <p className="text-sm text-muted-foreground">{empty ? text.none : text.pick}</p>
      ) : (
        <>
          <RulePanel
            kind="firewall"
            rules={settings.firewall}
            disabled={busy}
            allowed={snapshot.access.firewall}
            section={snapshot.sections?.firewall}
            firewallEnabled={snapshot.firewallEnabled}
            change={change}
          />
          <Panel>
            <PanelHeader
              title={text.cdn}
              description={preview ? text.cdnHelp : text.liveCdn}
              actions={
                preview ? (
                  <ModeButton
                    enabled={settings.cdn === true}
                    disabled={busy}
                    allowed={snapshot.access.cdn}
                    onClick={() => void change({ op: 'cdn', enabled: !settings.cdn })}
                  />
                ) : (
                  snapshot.access.cdn && (
                    <div className="flex flex-wrap gap-2">
                      {confirmPurge && (
                        <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirmPurge(false)}>
                          {text.cancel}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          if (!confirmPurge) setConfirmPurge(true)
                          else void change({ op: 'cdn_purge', confirm: true }).then(() => setConfirmPurge(false))
                        }}
                      >
                        {confirmPurge ? text.confirmPurge : text.wholePurge}
                      </Button>
                    </div>
                  )
                )
              }
            />
          </Panel>
          <RulePanel
            kind="redirects"
            rules={settings.redirects}
            disabled={busy}
            allowed={snapshot.access.content}
            section={snapshot.sections?.redirects}
            change={change}
          />
          <Panel>
            <PanelHeader
              title={text.cache}
              description={preview ? text.cacheHelp : text.liveCache}
              actions={
                preview && (
                  <ModeButton
                    enabled={settings.cache === true}
                    disabled={busy}
                    allowed={snapshot.access.content}
                    onClick={() => void change({ op: 'cache', enabled: !settings.cache })}
                  />
                )
              }
            />
            <div className="space-y-3 px-5 pb-5">
              {snapshot.access.content && (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void change({ op: 'purge', path: purgePath })
                  }}
                >
                  <Input
                    aria-label={text.path}
                    placeholder="/"
                    required
                    maxLength={256}
                    value={purgePath}
                    onChange={(event) => setPurgePath(event.target.value)}
                    className="w-52 font-mono"
                  />
                  <Button type="submit" variant="outline" size="sm" disabled={busy}>
                    {preview ? text.purge : text.livePurge}
                  </Button>
                </form>
              )}
              {settings.purged && (
                <p className="text-sm text-muted-foreground">
                  {preview ? text.lastPurge : text.lastLivePurge} <code>{settings.purged.all ? text.allPaths : settings.purged.path}</code>
                </p>
              )}
            </div>
          </Panel>
          <RulePanel
            kind="routing"
            rules={settings.routing}
            disabled={busy}
            allowed={snapshot.access.content}
            section={snapshot.sections?.routing}
            change={change}
          />
        </>
      )}
    </>
  )
}

function ModeButton({ enabled, disabled, allowed, onClick }: { enabled: boolean; disabled: boolean; allowed: boolean; onClick: () => void }) {
  const text = useWords()
  return (
    <div className="flex items-center gap-2">
      <Badge variant="secondary">{enabled ? text.enabled : text.disabled}</Badge>
      {allowed && (
        <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={onClick}>
          {enabled ? text.disable : text.enable}
        </Button>
      )}
    </div>
  )
}

function RulePanel({
  kind,
  rules,
  disabled,
  allowed,
  section,
  firewallEnabled,
  change,
}: {
  kind: 'firewall' | 'redirects' | 'routing'
  rules: NetworkRule[]
  disabled: boolean
  allowed: boolean
  section?: NonNullable<NetworkView['sections']>['firewall']
  firewallEnabled?: boolean
  change: (fields: Record<string, unknown>) => Promise<boolean>
}) {
  const text = useWords()
  const [path, setPath] = useState('')
  const [value, setValue] = useState(kind === 'firewall' ? 'block' : '')
  const description =
    kind === 'firewall'
      ? section
        ? text.liveFirewall
        : text.firewallHelp
      : kind === 'redirects'
        ? section
          ? text.liveRedirect
          : text.redirectHelp
        : text.routingHelp
  const version = section ? { version: section.version } : {}

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (await change({ op: 'add', kind, path, value, ...version })) {
      setPath('')
      if (kind !== 'firewall') setValue('')
    }
  }

  return (
    <Panel>
      <PanelHeader
        title={text[kind]}
        description={description}
        actions={
          firewallEnabled !== undefined && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{firewallEnabled ? text.enabled : text.disabled}</Badge>
              {allowed && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void change({ op: 'firewall_enabled', enabled: !firewallEnabled, ...version })}
                >
                  {firewallEnabled ? text.firewallOff : text.firewallOn}
                </Button>
              )}
            </div>
          )
        }
      />
      {section?.staging && (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-4 text-sm text-muted-foreground">
          <Badge variant="secondary">{text.draft}</Badge>
          {allowed && (
            <>
              <p>{text.publishHelp}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => void change({ op: 'publish', kind, version: section.staging })}
              >
                {text.publish}
              </Button>
            </>
          )}
        </div>
      )}
      {!!section?.omitted && <p className="px-5 pb-4 text-sm text-muted-foreground">{text.omitted}</p>}
      {rules.length ? (
        <ul className="divide-y border-t">
          {rules.map((rule) => (
            <li key={rule.id} className="flex items-center gap-3 px-5 py-2 text-sm">
              <code className="min-w-0 flex-1 break-all">{rule.path}</code>
              <span className="min-w-0 flex-1 break-all text-muted-foreground">
                {rule.value === 'block' ? text.block : rule.value === 'allow' ? (section ? text.bypass : text.allow) : rule.value}
                {rule.status !== undefined && (
                  <Badge className="ml-2" variant="secondary">
                    {rule.status}
                  </Badge>
                )}
              </span>
              {allowed && (
                <Button
                  type="button"
                  aria-label={text.remove + ' ' + rule.path}
                  size="icon-sm"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => void change({ op: 'remove', kind, rule: rule.id, ...version })}
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-4 text-sm text-muted-foreground">{text.empty}</p>
      )}
      {allowed ? (
        <form className="flex flex-wrap items-center gap-2 border-t p-4" onSubmit={(event) => void add(event)}>
          <Input
            aria-label={text.path}
            className="w-44 font-mono"
            required
            maxLength={256}
            placeholder="/example"
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
          {kind === 'firewall' ? (
            <Select value={value} onValueChange={setValue}>
              <SelectTrigger aria-label={text.action} className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="allow">{section ? text.bypass : text.allow}</SelectItem>
                <SelectItem value="block">{text.block}</SelectItem>
              </SelectContent>
            </Select>
          ) : (
            <Input
              aria-label={text.destination}
              className="w-52 font-mono"
              required
              maxLength={256}
              placeholder="/new-path"
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          )}
          <Button type="submit" size="sm" variant="outline" disabled={disabled}>
            <Plus />
            {text.add}
          </Button>
        </form>
      ) : (
        <p className="px-5 pb-4 text-xs text-muted-foreground">{text.readonly}</p>
      )}
    </Panel>
  )
}
