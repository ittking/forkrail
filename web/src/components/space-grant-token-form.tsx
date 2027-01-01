import { useQuery } from '#/lib/react-query'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { spaceRequest } from '#/lib/spaces'
import { Button } from './ui/button'
import { Checkbox } from './ui/checkbox'
import { Input } from './ui/input'

export type GrantWords = (zh: string, en: string) => string
export type TokenConnection = { canAdd: boolean; id: string; name: string; login: string; repositories: string[]; updated: number }
type Repository = { repository: string; repositoryId: number; branch: string }
type Verified = { login: string; repos: Repository[] }

export const repoLimit = 40
export const repoKey = (value: string) => value.toLowerCase()

export function grantError(error: unknown, t: GrantWords, op?: string) {
  const code = error instanceof Error ? error.message : ''
  if (op === 'tokenCatalog' && code === 'forbidden')
    return t(
      '无法读取仓库。请检查令牌是否过期、已撤销或权限不足。',
      'Cannot list repositories. Check token expiry, revocation and permissions.',
    )
  if (code === 'forbidden' || code === 'unauthorized')
    return t(
      '请检查工作空间权限。验证令牌时，请同时检查 GitHub 仓库权限。',
      'Check your workspace permissions and, when verifying a token, its GitHub repository access.',
    )
  if (['invalid_token', 'token_invalid', 'token_expired', 'github_unauthorized'].includes(code))
    return t(
      'GitHub 未接受此令牌。请检查令牌是否已过期、吊销或输入有误。',
      'GitHub rejected the token. Check whether it expired, was revoked, or was entered incorrectly.',
    )
  if (['conflict', 'in_use', 'token_in_use', 'credential_in_use'].includes(code)) {
    if (op === 'tokenRemove')
      return t(
        '连接可能仍有关联应用。解除关联并刷新后重试。',
        'This connection may still have linked apps. Unlink them and refresh before retrying.',
      )
    return t(
      '连接状态已变化，或仓库已被授权。请刷新后重试。',
      'The connection changed or a repository is already authorized. Refresh and try again.',
    )
  }
  if (code === 'not_found')
    return t('此连接或仓库已不存在。请刷新后重试。', 'The connection or repository no longer exists. Refresh and try again.')
  if (code === 'rate_limited') return t('请求过于频繁，请稍后重试。', 'Too many requests. Try again later.')
  if (code === 'invalid_request') {
    if (op === 'tokenVerify') return t('请输入有效的 GitHub 个人访问令牌。', 'Enter a valid GitHub personal access token.')
    if (op === 'tokenSave' || op === 'tokenRotate')
      return t(
        '请检查名称和所选仓库。轮换令牌必须覆盖原有的全部仓库。',
        'Check the name and repositories. A replacement token must cover every existing repository.',
      )
    return t('请求无效。请检查输入后重试。', 'The request is invalid. Check your input and try again.')
  }
  if (op === 'tokenVerify')
    return t('暂时无法验证令牌。请检查令牌权限并稍后重试。', 'Could not verify the token. Check its permissions and try again shortly.')
  return t('暂时无法完成操作。请检查连接状态后重试。', 'Could not complete the operation. Check the connection and try again.')
}

export function SpaceGrantTokenForm({
  slug,
  rotation,
  adding,
  existing,
  t,
  onSaved,
  onBusyChange,
}: {
  slug: string
  adding?: TokenConnection
  rotation?: TokenConnection
  existing: Set<string>
  t: GrantWords
  onSaved: () => void
  onBusyChange: (busy: boolean) => void
}) {
  const [token, setToken] = useState('')
  const limit = repoLimit - (adding?.repositories.length ?? 0)
  const [name, setName] = useState(adding?.name ?? rotation?.name ?? '')
  const [verification, setVerified] = useState<Verified>()
  const catalog = useQuery({
    queryKey: ['token-catalog', slug, adding?.id],
    enabled: !!adding,
    queryFn: () => spaceRequest<Verified>('grants', { slug, op: 'tokenCatalog', id: adding!.id }),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const verified = adding ? catalog.data : verification
  const [chosen, setChosen] = useState<number[]>([])
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState<'verify' | 'save'>()
  const [error, setError] = useState('')
  const required = new Set(rotation?.repositories ?? [])
  const verifiedNames = new Set(verified?.repos.map((repo) => repo.repository) ?? [])
  const missing = rotation?.repositories.filter((repo) => !verifiedNames.has(repo)) ?? []
  const count = rotation ? required.size - missing.length : chosen.length
  const visible = verified?.repos.filter((repo) => {
    const key = repoKey(repo.repository)
    return (!rotation || required.has(repo.repository)) && key.includes(repoKey(filter.trim()))
  })

  async function verify() {
    const value = token.trim()
    if (!value || busy) return
    setBusy('verify')
    onBusyChange(true)
    setError('')
    setVerified(undefined)
    setChosen([])
    setFilter('')
    try {
      const result = await spaceRequest<Verified>('grants', { slug, op: 'tokenVerify', token: value })
      const repos = [...new Map(result.repos.map((repo) => [repo.repositoryId, repo])).values()]
      setVerified({ login: result.login, repos })
      if (!name.trim() && !rotation) setName(result.login)
    } catch (error) {
      setError(grantError(error, t, 'tokenVerify'))
    } finally {
      setBusy(undefined)
      onBusyChange(false)
    }
  }

  async function save() {
    if (busy || !verified || !name.trim() || name.length > 80 || missing.length || count < 1 || count > limit) return
    const repositoryIds = rotation
      ? verified.repos.filter((repo) => required.has(repo.repository)).map((repo) => repo.repositoryId)
      : chosen
    if (rotation && repositoryIds.length !== required.size) return
    setBusy('save')
    onBusyChange(true)
    setError('')
    try {
      await spaceRequest('grants', {
        slug,
        repositoryIds,
        ...(adding
          ? { op: 'tokenAdd', id: adding.id }
          : { op: 'tokenSave', token: token.trim(), name: name.trim(), ...(rotation ? { id: rotation.id } : {}) }),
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
    <div className="grid gap-3">
      {adding ? (
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground" role="status">
            {catalog.isFetching
              ? t('正在读取仓库…', 'Loading repositories…')
              : t(
                  '仅列出令牌有权访问的仓库。若有遗漏，请在 GitHub 更新授权后刷新。',
                  'Only accessible repositories are listed. If any are missing, update access on GitHub and refresh.',
                )}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={catalog.isFetching || !!busy}
            onClick={() => {
              setError('')
              setChosen([])
              void catalog.refetch()
            }}
          >
            <RefreshCw className={catalog.isFetching ? 'animate-spin' : ''} />
            {t('刷新', 'Refresh')}
          </Button>
        </div>
      ) : (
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
                setChosen([])
                setError('')
              }}
            />
          </label>
          <p className="text-sm text-muted-foreground">
            {t(
              '建议使用细粒度令牌，仅授予所需仓库的内容读取权限。验证会检查令牌可访问的仓库。',
              'Use a fine-grained token with read access to Contents for the repositories you need. Verification checks which repositories the token can access.',
            )}
          </p>
          <Button type="submit" variant="outline" className="justify-self-start" disabled={!!busy || !token.trim()}>
            {busy === 'verify' ? t('正在验证…', 'Verifying…') : t('验证令牌', 'Verify token')}
          </Button>
        </form>
      )}
      {adding && catalog.isError && (
        <p role="alert" className="text-sm text-destructive">
          {grantError(catalog.error, t, 'tokenCatalog')}
        </p>
      )}
      {!!error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {verified && !(adding && (catalog.isError || catalog.isFetching)) && (
        <form
          className="grid min-h-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <p className="text-sm font-medium">
            {t('GitHub 账号', 'GitHub account')} · {verified.login}
          </p>
          {!adding && (
            <label className="grid gap-1.5 text-sm font-medium">
              {t('连接名称', 'Connection name')}
              <Input required maxLength={80} value={name} disabled={!!busy} onChange={(event) => setName(event.target.value)} />
            </label>
          )}
          {rotation && (
            <p className="text-sm text-muted-foreground">
              {t(
                '轮换令牌会保留现有仓库和应用关联。新令牌须来自同一 GitHub 账号，并能访问这些仓库。',
                'Rotation keeps existing repositories and app links. Use a token from the same GitHub account with access to those repositories.',
              )}
            </p>
          )}
          {!!missing.length && (
            <p role="alert" className="break-all text-sm text-destructive">
              {t('新令牌缺少以下仓库的访问权限', 'The new token lacks access to these repositories')} · {missing.join(', ')}
            </p>
          )}
          {!rotation && (
            <Input
              aria-label={t('搜索仓库', 'Search repositories')}
              placeholder={t('搜索仓库', 'Search repositories')}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          )}
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {rotation
              ? t('已验证 ' + count + ' / ' + required.size + ' 个仓库', count + ' of ' + required.size + ' repositories verified')
              : t('已选择 ' + chosen.length + ' / ' + limit + ' 个仓库', chosen.length + ' of ' + limit + ' repositories selected')}
          </p>
          {visible?.length ? (
            <div className="max-h-48 divide-y overflow-auto rounded-md border px-3">
              {visible.map((repo) => {
                const checked = !!rotation || !!adding?.repositories.includes(repo.repository) || chosen.includes(repo.repositoryId)
                const already = !rotation && existing.has(repoKey(repo.repository))
                return (
                  <label key={repo.repositoryId} className="flex items-center gap-3 py-2 text-sm">
                    <Checkbox
                      checked={checked}
                      disabled={!!rotation || !!busy || already || (!checked && chosen.length >= limit)}
                      onCheckedChange={(next) =>
                        setChosen((before) => {
                          if (next !== true) return before.filter((id) => id !== repo.repositoryId)
                          return before.length < limit && !before.includes(repo.repositoryId) ? [...before, repo.repositoryId] : before
                        })
                      }
                    />
                    <span className="min-w-0 break-all">
                      {repo.repository}
                      <span className="ms-2 text-xs text-muted-foreground">{already ? t('已添加', 'Already added') : repo.branch}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {filter.trim()
                ? t('未找到匹配的仓库。', 'No matching repositories.')
                : t('没有可用仓库。请检查令牌的仓库权限。', 'No repositories available. Check the token’s repository access.')}
            </p>
          )}
          <Button type="submit" disabled={!!busy || !name.trim() || name.length > 80 || !!missing.length || count < 1 || count > limit}>
            {busy === 'save'
              ? t('正在保存…', 'Saving…')
              : adding
                ? t('添加仓库', 'Add repositories')
                : rotation
                  ? t('更换令牌', 'Replace token')
                  : t('保存连接', 'Save connection')}
          </Button>
        </form>
      )}
    </div>
  )
}
