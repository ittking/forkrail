import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Checkbox } from './ui/checkbox'

type Key = { id: string; name: string; write: boolean; expires: number; active: boolean }
export function SpaceAccess({ view }: { view: SpaceView }) {
  const { i18n } = useTranslation()
  const t = (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
  const { slug, role } = view.current!
  const [rows, setRows] = useState<Key[]>([])
  const [token, setToken] = useState('')
  const [name, setName] = useState('')
  const [write, setWrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [revision, update] = useState(0)
  const [failed, fail] = useState(false)
  const [confirm, ask] = useState('')
  useEffect(() => {
    let live = true
    void spaceRequest<Key[]>('access', { op: 'list', slug })
      .then((v) => {
        if (live) {
          setRows(v)
          fail(false)
        }
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [slug, revision])
  async function change(id?: string) {
    setBusy(true)
    setToken('')
    try {
      const data = await spaceRequest<{ token?: string }>('access', { slug, ...(id ? { op: 'revoke', id } : { op: 'issue', name, write }) })
      setToken(data.token ?? '')
      setName('')
      setWrite(false)
      ask('')
      update((n) => n + 1)
    } catch {
      toast.error(t('操作失败，请检查权限或令牌数量。', 'Check your permissions and token limit.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl bg-card p-5 shadow-card">
        <h2 className="font-medium">{t('个人访问令牌', 'Personal access tokens')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            '令牌仅适用于当前空间，30 天后过期。角色变更或离开空间会使其失效。MCP 始终只读。',
            'Tokens are limited to this workspace for 30 days. Changing roles or leaving invalidates them. MCP is always read-only.',
          )}
        </p>
        <form
          className="flex flex-wrap items-center gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void change()
          }}
        >
          <Input
            className="min-w-40 flex-1"
            required
            maxLength={64}
            aria-label={t('令牌名称', 'Token name')}
            placeholder={t('令牌名称', 'Token name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {role !== 'viewer' && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={write} onCheckedChange={(v) => setWrite(v === true)} />
              {t('允许应用写入', 'Allow app writes')}
            </label>
          )}
          <Button disabled={busy || !name.trim() || !!token}>{t('创建令牌', 'Create token')}</Button>
        </form>
        {token && (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm">{t('仅显示一次，请保存到密码管理器。', 'Shown once. Save it to a password manager.')}</p>
            <Input
              type="password"
              autoComplete="off"
              readOnly
              value={token}
              onFocus={(e) => e.target.select()}
              aria-label={t('新令牌', 'New token')}
            />
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(token)
                  toast.success(t('已复制', 'Copied'))
                } catch {
                  toast.error(t('请手动复制', 'Copy manually'))
                }
              }}
            >
              {t('复制', 'Copy')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setToken('')}>
              {t('已保存，关闭', 'Saved, close')}
            </Button>
          </div>
        )}
        {failed && <p role="alert">{t('无法载入令牌', 'Could not load tokens')}</p>}
        {rows.map((r) => (
          <div className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm" key={r.id}>
            <b className="flex-1 break-all">{r.name}</b>
            <span>{!r.active ? t('已失效', 'Inactive') : r.write ? t('读写', 'Read and write') : t('只读', 'Read only')}</span>
            <span>{new Date(r.expires).toLocaleDateString(i18n.language)}</span>
            {confirm === r.id ? (
              <>
                <Button disabled={busy} variant="destructive" size="sm" onClick={() => void change(r.id)}>
                  {t('确认撤销', 'Confirm revocation')}
                </Button>
                <Button variant="ghost" onClick={() => ask('')}>
                  {t('取消', 'Cancel')}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" onClick={() => ask(r.id)}>
                {t('撤销', 'Revoke')}
              </Button>
            )}
          </div>
        ))}
      </section>
      <section className="space-y-4 rounded-xl bg-card p-5 text-sm shadow-card">
        {['/api/v1/workspaces/', '/mcp/workspaces/'].map((base, i) => (
          <div className="space-y-1" key={base}>
            <h2 className="font-medium">{i ? 'MCP' : 'API'}</h2>
            <code className="break-all">{location.origin + base + slug}</code>
          </div>
        ))}
        <p>
          {t(
            'API 和 MCP 使用 Bearer 令牌。CLI 从环境变量 ORBIT_WORKSPACE_TOKEN 读取令牌。',
            'Use Bearer authentication for API and MCP. The CLI reads ORBIT_WORKSPACE_TOKEN from the environment.',
          )}
        </p>
        <pre className="overflow-auto rounded-lg bg-muted p-3">
          {'export ORBIT_WORKSPACE_ORIGIN=' + location.origin + '\nexport ORBIT_WORKSPACE=' + slug + '\norbit workspace projects'}
        </pre>
      </section>
    </div>
  )
}
