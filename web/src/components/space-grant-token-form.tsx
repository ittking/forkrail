import { useState } from 'react'
import { spaceRequest } from '#/lib/spaces'
import { Button } from './ui/button'
import { Input } from './ui/input'

export type GrantWords = (zh: string, en: string) => string
export type TokenConnection = { id: string; name: string; login: string; updated: number }
type Repository = { repository: string; repositoryId: number; branch: string }
type Verified = { login: string; repos: Repository[] }

export function grantError(error: unknown, t: GrantWords, op?: string) {
  const code = error instanceof Error ? error.message : ''
  if (code === 'forbidden' || code === 'unauthorized')
    return t(
      '请检查工作空间权限，以及 GitHub 令牌是否仍可访问所需仓库。',
      'Check your workspace access and whether the GitHub token can still reach the required repositories.',
    )
  if (['invalid_token', 'token_invalid', 'token_expired', 'github_unauthorized'].includes(code))
    return t(
      'GitHub 未接受此令牌。请检查令牌是否已过期、吊销或输入有误。',
      'GitHub rejected the token. Check whether it expired, was revoked, or was entered incorrectly.',
    )
  if (['conflict', 'in_use', 'token_in_use', 'credential_in_use'].includes(code)) {
    if (op === 'tokenRemove')
      return t(
        '此令牌仍有关联应用。请先在应用中解除或更换代码源。',
        'This token still has linked apps. Disconnect or replace their source first.',
      )
    if (op === 'tokenRotate')
      return t(
        '新令牌必须属于同一 GitHub 账号，并覆盖此连接下现有应用使用的全部仓库。',
        'The replacement token must belong to the same GitHub account and cover every repository used by linked apps.',
      )
    return t('连接状态已变化，请刷新后重试。', 'The connection changed. Refresh and try again.')
  }
  if (code === 'not_found')
    return t('此连接已不存在。请刷新后重试。', 'The connection no longer exists. Refresh and try again.')
  if (code === 'rate_limited') return t('请求过于频繁，请稍后重试。', 'Too many requests. Try again later.')
  if (code === 'invalid_request') {
    if (op === 'tokenVerify') return t('请输入有效的 GitHub 个人访问令牌。', 'Enter a valid GitHub personal access token.')
    if (op === 'tokenSave' || op === 'tokenRotate')
      return t('请检查连接名称和令牌。', 'Check the connection name and token.')
    return t('请求无效。请检查输入后重试。', 'The request is invalid. Check your input and try again.')
  }
  if (op === 'tokenVerify')
    return t('暂时无法验证令牌。请检查令牌权限并稍后重试。', 'Could not verify the token. Check its permissions and try again shortly.')
  return t('暂时无法完成操作。请检查连接状态后重试。', 'Could not complete the operation. Check the connection and try again.')
}

export function SpaceGrantTokenForm({
  slug,
  rotation,
  t,
  onSaved,
  onBusyChange,
}: {
  slug: string
  rotation?: TokenConnection
  t: GrantWords
  onSaved: () => void
  onBusyChange: (busy: boolean) => void
}) {
  const [token, setToken] = useState('')
  const [name, setName] = useState(rotation?.name ?? '')
  const [verification, setVerified] = useState<Verified>()
  const [busy, setBusy] = useState<'verify' | 'save'>()
  const [error, setError] = useState('')

  async function verify() {
    const value = token.trim()
    if (!value || busy) return
    setBusy('verify')
    onBusyChange(true)
    setError('')
    setVerified(undefined)
    try {
      const result = await spaceRequest<Verified>('grants', { slug, op: 'tokenVerify', token: value })
      setVerified(result)
      if (!name.trim()) setName(result.login)
    } catch (error) {
      setError(grantError(error, t, 'tokenVerify'))
    } finally {
      setBusy(undefined)
      onBusyChange(false)
    }
  }

  async function save() {
    if (busy || !verification || !name.trim() || name.length > 80) return
    setBusy('save')
    onBusyChange(true)
    setError('')
    try {
      await spaceRequest('grants', {
        slug,
        op: 'tokenSave',
        token: token.trim(),
        name: name.trim(),
        ...(rotation ? { id: rotation.id } : {}),
      })
      setToken('')
      setVerified(undefined)
      onSaved()
    } catch (error) {
      setError(grantError(error, t, rotation ? 'tokenRotate' : 'tokenSave'))
    } finally {
      setBusy(undefined)
      onBusyChange(false)
    }
  }

  return (
    <div className="grid gap-4">
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void verify()
        }}
      >
        <label className="grid gap-1.5 text-sm font-medium">
          {rotation ? t('新个人访问令牌', 'New personal access token') : t('个人访问令牌', 'Personal access token')}
          <Input
            type="password"
            maxLength={512}
            autoComplete="off"
            spellCheck={false}
            disabled={!!busy}
            required
            value={token}
            onChange={(event) => {
              setToken(event.target.value)
              setVerified(undefined)
              setError('')
            }}
          />
        </label>
        <p className="text-sm text-muted-foreground">
          {t(
            '建议使用细粒度令牌，并授予读取仓库内容的权限。这里只保存令牌配置，仓库将在新建或连接应用时选择。',
            'Use a fine-grained token with read access to repository contents. Only the token configuration is saved here; repositories are selected when creating or connecting an app.',
          )}
        </p>
        <Button type="submit" variant="outline" className="justify-self-start" disabled={!!busy || !token.trim()}>
          {busy === 'verify' ? t('正在验证…', 'Verifying…') : t('验证令牌', 'Verify token')}
        </Button>
      </form>
      {!!error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {verification && (
        <form
          className="grid gap-3 rounded-lg border p-3"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <div className="text-sm">
            <p className="font-medium">
              {t('GitHub 账号', 'GitHub account')} · {verification.login}
            </p>
            <p className="mt-1 text-muted-foreground">
              {t(
                `令牌可访问 ${verification.repos.length} 个仓库，可在应用中选择。`,
                `The token can access ${verification.repos.length} repositories, selectable from an app.`,
              )}
            </p>
          </div>
          <label className="grid gap-1.5 text-sm font-medium">
            {t('配置名称', 'Configuration name')}
            <Input
              required
              maxLength={80}
              value={name}
              disabled={!!busy}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {rotation && (
            <p className="text-xs text-muted-foreground">
              {t(
                '更换令牌会保留现有应用关联；新令牌必须覆盖这些应用使用的全部仓库。',
                'Replacing the token keeps existing app links; the new token must cover every repository they use.',
              )}
            </p>
          )}
          <Button type="submit" disabled={!!busy || !name.trim() || name.length > 80}>
            {busy === 'save'
              ? t('正在保存…', 'Saving…')
              : rotation
                ? t('更换令牌', 'Replace token')
                : t('保存令牌', 'Save token')}
          </Button>
        </form>
      )}
    </div>
  )
}
