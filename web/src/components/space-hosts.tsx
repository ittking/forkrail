import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Copyable } from '#/components/common'
import { SettingCard } from '#/components/settings'
import { ConfirmDialog } from '#/components/staged'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import type { SpaceHostsResult } from '../server/space-hosts'

const en = {
  title: 'App domains',
  description: 'See the default host and custom domain for each app.',
  filter: 'Filter by app',
  all: 'All apps',
  empty: 'No apps to show.',
  loading: 'Loading app domains…',
  retry: 'Retry',
  defaultHost: 'Default host',
  builtinHost: 'Default domain',
  customHost: 'Custom domain',
  noCustom: 'No custom domain.',
  preview: 'Preview',
  previewHint: 'Use a .test domain to try the TXT verification flow. No DNS records, routing, or certificates are changed.',
  liveHint: 'Hosts serve after a production deployment is promoted. Custom hosts also need serving DNS records and a certificate.',
  livePendingHint: 'Publish this TXT record with your DNS provider and then verify it here.',
  provisioning: 'TXT verified. Retry connecting the domain if routing is still pending.',
  liveVerify: 'Verify and connect',
  liveVerified: 'Domain connected. Check DNS and TLS status below.',
  waiting: 'Waiting for production routing',
  serving: 'Routed to production',
  tlsIssued: 'Certificate issued',
  tlsPending: 'Certificate pending',
  tlsInvalid: 'Certificate invalid',
  tlsRenewal: 'Certificate renewal failed',
  records: 'DNS records',
  routingUnavailable: 'Routing status is temporarily unavailable.',
  bindDefault: 'Connect or retry default host',
  removeDefault: 'Disconnect default host',
  removeDefaultTitle: 'Disconnect the default host under the workspace root?',
  removeDefaultHint: 'The default domain remains available after production promotion.',
  defaultBound: 'Default host connected. Check DNS and TLS status below.',
  defaultRemoved: 'Default host disconnected.',
  cancel: 'Cancel verification',
  cancelTitle: 'Cancel pending verification?',
  cancelled: 'Verification cancelled.',
  readOnly: 'Only workspace owners and admins can manage app domains.',
  domain: 'Domain name',
  add: 'Get TXT record',
  pending: 'Awaiting verification',
  pendingHint: 'This preview simulates the TXT lookup. You do not need to update DNS.',
  record: 'TXT record name',
  value: 'TXT record value',
  verify: 'Simulate verification',
  verified: 'Domain verified in preview.',
  remove: 'Remove domain',
  removeTitle: 'Remove the custom domain and any pending verification?',
  removeHint: 'The app will still have its default host.',
  removed: 'Custom domain removed.',
  working: 'Working…',
  forbidden: 'You no longer have permission to manage these domains.',
  notFound: 'This app is no longer in the workspace.',
  invalid: 'Check the domain and TXT record, or start a new verification.',
  conflict: 'This domain overlaps with a reserved or claimed domain, or the settings changed. Reload before trying again.',
  unavailable: 'App domains are currently unavailable.',
  refreshFailed: 'The change was saved. Reload to see it.',
}
const zh: typeof en = {
  title: '应用域名',
  description: '查看各应用的默认访问地址和自定义域名。',
  filter: '按应用筛选',
  all: '全部应用',
  empty: '暂无应用。',
  loading: '正在加载应用域名…',
  retry: '重试',
  defaultHost: '默认访问地址',
  builtinHost: '默认域名',
  customHost: '自定义域名',
  noCustom: '未设置自定义域名。',
  preview: '预览',
  previewHint: '可使用 .test 域名试用 TXT 验证流程。预览不会更改 DNS 记录、路由或证书。',
  liveHint: '将部署提升到生产环境后，域名才会提供访问。自定义域名还需要配置访问所需的 DNS 记录并签发证书。',
  livePendingHint: '请在 DNS 服务商处添加此 TXT 记录，然后返回这里验证。',
  provisioning: 'TXT 已验证。如果路由仍未就绪，请重试接入。',
  liveVerify: '验证并接入',
  liveVerified: '域名已接入。请查看下方的 DNS 和 TLS 状态。',
  waiting: '等待生产路由',
  serving: '已路由到生产环境',
  tlsIssued: '证书已签发',
  tlsPending: '等待签发证书',
  tlsInvalid: '证书无效',
  tlsRenewal: '证书续签失败',
  records: 'DNS 记录',
  routingUnavailable: '暂时无法读取路由状态。',
  bindDefault: '接入或重试默认域名',
  removeDefault: '解绑默认域名',
  removeDefaultTitle: '解绑工作空间根域下的默认域名？',
  removeDefaultHint: '部署提升到生产环境后，仍可使用 默认域名。',
  defaultBound: '默认域名已接入。请查看下方的 DNS 和 TLS 状态。',
  defaultRemoved: '默认域名已解绑。',
  cancel: '取消验证',
  cancelTitle: '取消待验证的域名？',
  cancelled: '已取消验证。',
  readOnly: '只有工作空间所有者和管理员可以管理应用域名。',
  domain: '域名',
  add: '获取 TXT 记录',
  pending: '待验证',
  pendingHint: '预览会模拟 TXT 查询，无需修改 DNS。',
  record: 'TXT 记录名称',
  value: 'TXT 记录值',
  verify: '模拟验证',
  verified: '域名已在预览中通过验证。',
  remove: '移除域名',
  removeTitle: '移除自定义域名并取消任何待验证记录？',
  removeHint: '应用仍可使用默认访问地址。',
  removed: '已移除自定义域名。',
  working: '处理中…',
  forbidden: '你已无权管理这些域名。',
  notFound: '此应用已不在工作空间中。',
  invalid: '请检查域名和 TXT 记录，或重新发起验证。',
  conflict: '域名与已保留或已登记的域名重叠，或设置已变更。请刷新后重试。',
  unavailable: '应用域名暂时不可用。',
  refreshFailed: '更改已保存，请刷新查看。',
}

type Text = typeof en
type Row = SpaceHostsResult['projects'][number]

function errorLabel(error: unknown, t: Text) {
  switch (error instanceof Error ? error.message : '') {
    case 'forbidden':
      return t.forbidden
    case 'not_found':
      return t.notFound
    case 'invalid_request':
      return t.invalid
    case 'conflict':
      return t.conflict
    default:
      return t.unavailable
  }
}

export function SpaceHosts({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { i18n } = useTranslation()
  const text = (i18n.resolvedLanguage ?? i18n.language ?? 'en').startsWith('zh') ? zh : en
  if (!view.current) return null
  return <Hosts key={view.current.id + ':' + (project?.id ?? 'all')} slug={view.current.slug} projectId={project?.id} text={text} />
}

function Hosts({ slug, projectId, text }: { slug: string; projectId?: string; text: Text }) {
  const [data, setData] = useState<SpaceHostsResult>()
  const [error, setError] = useState<Error | null>(null)
  const [filter, setFilter] = useState('all')
  const serial = useRef(0)
  const load = useCallback(async () => {
    const attempt = ++serial.current
    setError(null)
    try {
      const answer = await spaceRequest<SpaceHostsResult>('hosts', {
        slug,
        op: 'list',
        ...(projectId ? { id: projectId } : {}),
      })
      if (attempt === serial.current) setData(answer)
      return true
    } catch (error) {
      if (attempt === serial.current) setError(error instanceof Error ? error : new Error('unavailable'))
      return false
    }
  }, [slug, projectId])

  useEffect(() => {
    void load()
    return () => {
      serial.current++
    }
  }, [load])

  const chosen = data?.projects.some((row) => row.id === filter) ? filter : 'all'
  const rows = data?.projects.filter((row) => chosen === 'all' || row.id === chosen) ?? []
  return (
    <SettingCard title={text.title} description={text.description}>
      {error && (
        <div className="flex flex-wrap items-center gap-2 pb-3">
          <p role="alert" className="text-sm text-destructive">
            {errorLabel(error, text)}
          </p>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {text.retry}
          </Button>
        </div>
      )}
      {!data && !error && (
        <p role="status" className="text-sm text-muted-foreground">
          {text.loading}
        </p>
      )}
      {data && (
        <div className="grid gap-4">
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {data.preview && <Badge variant="secondary">{text.preview}</Badge>}
            {data.preview ? text.previewHint : text.liveHint}
          </p>
          {!data.canManage && <p className="text-xs text-muted-foreground">{text.readOnly}</p>}
          {!projectId && data.projects.length > 0 && (
            <Select value={chosen} onValueChange={setFilter}>
              <SelectTrigger aria-label={text.filter}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="all">{text.all}</SelectItem>
                {data.projects.map((row) => (
                  <SelectItem key={row.id} value={row.id}>
                    {row.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {rows.length ? (
            <div className="grid gap-3">
              {rows.map((row) => (
                <ProjectHost key={row.id} slug={slug} row={row} manage={data.canManage} preview={data.preview} reload={load} text={text} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{text.empty}</p>
          )}
        </div>
      )}
    </SettingCard>
  )
}

function ProjectHost({
  slug,
  row,
  manage,
  preview,
  reload,
  text,
}: {
  slug: string
  row: Row
  manage: boolean
  preview: boolean
  reload: () => Promise<boolean>
  text: Text
}) {
  const id = useId()
  const [domain, setDomain] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<'remove' | 'removeDefault' | null>(null)
  const locked = useRef(false)
  const apply = async (op: 'add' | 'verify' | 'remove' | 'bindDefault' | 'removeDefault') => {
    if (!manage || locked.current) return false
    locked.current = true
    setBusy(true)
    try {
      await spaceRequest('hosts', {
        slug,
        id: row.id,
        op,
        ...(op === 'add' ? { domain: domain.trim() } : {}),
      })
      if (op === 'add') setDomain('')
      if (op === 'verify') toast.success(preview ? text.verified : text.liveVerified)
      if (op === 'remove') toast.success(preview || row.customHost || row.provisioning ? text.removed : text.cancelled)
      if (op === 'bindDefault') toast.success(text.defaultBound)
      if (op === 'removeDefault') toast.success(text.defaultRemoved)
      if (!(await reload())) toast.error(text.refreshFailed)
      return true
    } catch (error) {
      toast.error(errorLabel(error, text))
      if (op === 'verify' || op === 'bindDefault') await reload()
      return false
    } finally {
      locked.current = false
      setBusy(false)
    }
  }

  return (
    <section className="rounded-xl border p-4">
      <h3 className="break-all text-sm font-semibold">{row.name}</h3>
      <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">{text.defaultHost}</dt>
          <dd>
            <Copyable text={row.defaultHost} display={<span className="break-all whitespace-normal">{row.defaultHost}</span>} />
            {row.defaultRouting && <HostRouting value={row.defaultRouting} text={text} />}
            {row.hasRoot && !row.defaultRouting && !row.routingUnavailable && <p className="text-xs text-muted-foreground">{text.waiting}</p>}
          </dd>
        </div>
        {row.builtinHost && (
          <div>
            <dt className="text-xs text-muted-foreground">{text.builtinHost}</dt>
            <dd>
              <Copyable text={row.builtinHost} display={<span className="break-all whitespace-normal">{row.builtinHost}</span>} />
            </dd>
          </div>
        )}
        <div>
          <dt className="text-xs text-muted-foreground">{text.customHost}</dt>
          <dd className="break-all">
            {row.customHost ? (
              <Copyable text={row.customHost} display={<span className="break-all whitespace-normal">{row.customHost}</span>} />
            ) : (
              text.noCustom
            )}
            {row.customRouting && <HostRouting value={row.customRouting} text={text} />}
            {!preview && row.customHost && !row.customRouting && !row.routingUnavailable && <p>{text.waiting}</p>}
          </dd>
        </div>
      </dl>
      {row.routingUnavailable && <p className="mt-2 text-xs text-muted-foreground">{text.routingUnavailable}</p>}
      {!preview && row.provisioning && (
        <p role="status" className="mt-2 text-xs text-muted-foreground">
          {text.provisioning}
        </p>
      )}
      {manage && row.hasRoot && (
        <div className="mt-3 flex flex-wrap gap-2">
          {!row.defaultRouting?.serving && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void apply('bindDefault')}>
              {text.bindDefault}
            </Button>
          )}
          {row.managedDefault && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm('removeDefault')}>
              {text.removeDefault}
            </Button>
          )}
        </div>
      )}
      {manage && (
        <>
          {(preview || (!row.customHost && !row.provisioning)) && (
            <form
              className="mt-4 flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (domain.trim()) void apply('add')
              }}
            >
              <div className="grid min-w-44 flex-1 gap-2">
                <Label htmlFor={id}>{text.domain}</Label>
                <Input
                  id={id}
                  required
                  disabled={busy}
                  placeholder={preview ? 'shop.example.test' : 'shop.example.com'}
                  value={domain}
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(event) => setDomain(event.target.value)}
                />
              </div>
              <Button type="submit" disabled={busy || !domain.trim()}>
                {text.add}
              </Button>
            </form>
          )}
          {row.pending && (
            <div className="mt-3 grid gap-2 rounded-lg bg-muted/40 p-3 text-xs">
              <span>
                <strong>{text.pending}</strong> · {row.pending.domain}
              </span>
              <p className="text-muted-foreground">{preview ? text.pendingHint : text.livePendingHint}</p>
              <dl className="grid gap-1">
                <div>
                  <dt>{text.record}</dt>
                  <dd>
                    <Copyable text={row.pending.record} display={<span className="break-all whitespace-normal">{row.pending.record}</span>} />
                  </dd>
                </div>
                <div>
                  <dt>{text.value}</dt>
                  <dd>
                    <Copyable text={row.pending.value} display={<span className="break-all whitespace-normal">{row.pending.value}</span>} />
                  </dd>
                </div>
              </dl>
            </div>
          )}
          {(row.pending || row.customHost || row.provisioning) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {(row.pending || row.provisioning) && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void apply('verify')}>
                  {preview ? text.verify : text.liveVerify}
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirm('remove')}>
                {preview || row.customHost || row.provisioning ? text.remove : text.cancel}
              </Button>
            </div>
          )}
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title={
            confirm === 'removeDefault'
              ? text.removeDefaultTitle
              : preview || row.customHost || row.provisioning
                ? text.removeTitle
                : text.cancelTitle
          }
          description={confirm === 'removeDefault' ? text.removeDefaultHint : preview || row.customHost || row.provisioning ? text.removeHint : ''}
          label={confirm === 'removeDefault' ? text.removeDefault : preview || row.customHost || row.provisioning ? text.remove : text.cancel}
          busy={text.working}
          destructive
          onClose={() => setConfirm(null)}
          onConfirm={() => apply(confirm)}
        />
      )}
    </section>
  )
}

function HostRouting({ value, text }: { value: NonNullable<Row['customRouting']>; text: Text }) {
  const tls = {
    issued: text.tlsIssued,
    pending: text.tlsPending,
    invalid: text.tlsInvalid,
    renewal_failed: text.tlsRenewal,
  }
  return (
    <div className="mt-1 grid gap-1 text-xs text-muted-foreground">
      <p>
        {value.serving ? text.serving : text.waiting} · {tls[value.certificate]}
      </p>
      {value.records.length > 0 && (
        <details>
          <summary>{text.records}</summary>
          <ul className="mt-1 grid gap-1">
            {value.records.map((record) => (
              <li key={record.type + ':' + record.fqdn + ':' + record.value}>
                <Copyable
                  text={record.value}
                  display={
                    <span className="break-all whitespace-normal">
                      {record.type} {record.fqdn} → {record.value}
                    </span>
                  }
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
