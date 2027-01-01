import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '#/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'

const words = {
  en: {
    title: 'Your account',
    scope: 'Your profile and sign-in sessions are personal. Changes apply across all your workspaces.',
    project: 'App',
    all: 'Workspace',
    profile: 'Profile',
    name: 'Display name',
    email: 'Email address',
    save: 'Save name',
    saving: 'Saving…',
    saved: 'Display name saved.',
    invalidName: 'Enter a display name of 1–80 characters.',
    sessions: 'Active sessions',
    current: 'Current session',
    device: 'Device',
    created: 'Signed in',
    expires: 'Expires',
    mobile: 'Phone',
    tablet: 'Tablet',
    desktop: 'Computer',
    other: 'Other device',
    revoke: 'Sign out other sessions',
    revoking: 'Signing out other sessions…',
    revoked: 'Other sessions signed out.',
    confirmation: 'Other devices and browsers will need to sign in again. This session will stay signed in.',
    cancel: 'Cancel',
    retry: 'Retry',
    loading: 'Loading your account…',
    empty: 'There are no active sessions to show.',
    preview: 'Local preview · changes apply to this sample account.',
    forbidden: 'This session no longer has access to the workspace.',
    not_found: 'The app is no longer in this workspace.',
    invalid_request: 'Check your selection or display name and try again.',
    conflict: 'Your account or sessions changed. Refresh and try again.',
    unavailable: 'Account management is temporarily unavailable. Try again later.',
  },
  'zh-CN': {
    title: '我的账号',
    scope: '这里只显示你本人的资料和登录会话。账号变更在所有工作空间生效。',
    project: '应用',
    all: '工作区',
    profile: '账号资料',
    name: '显示名',
    email: '邮箱地址',
    save: '保存显示名',
    saving: '正在保存…',
    saved: '显示名已保存。',
    invalidName: '请输入 1 至 80 个字符的显示名。',
    sessions: '活跃会话',
    current: '当前会话',
    device: '设备',
    created: '登录时间',
    expires: '到期时间',
    mobile: '手机',
    tablet: '平板',
    desktop: '电脑',
    other: '其他设备',
    revoke: '注销其他会话',
    revoking: '正在注销其他会话…',
    revoked: '其他会话已注销。',
    confirmation: '其他设备和浏览器需要重新登录。当前会话会保持登录。',
    cancel: '取消',
    retry: '重试',
    loading: '正在加载账号信息…',
    empty: '暂无活跃会话。',
    preview: '本地预览 · 更改仅作用于此样例账号。',
    forbidden: '当前会话已无权访问此工作区。',
    not_found: '该应用已不在此工作区。',
    invalid_request: '请检查所选应用或显示名后重试。',
    conflict: '账号或会话已变更，请刷新后重试。',
    unavailable: '账号管理暂时不可用，请稍后重试。',
  },
}
const errors = ['forbidden', 'not_found', 'invalid_request', 'conflict', 'unavailable'] as const
type ErrorCode = (typeof errors)[number]
type Data = {
  preview: boolean
  profile: { name: string; email: string }
  sessions: { id: string; created: number; expires: number; device: 'mobile' | 'tablet' | 'desktop' | 'other'; current: boolean }[]
}
type Result = { key: string } & ({ data: Data } | { error: ErrorCode })
type Props = { view: SpaceView; project?: SpaceProject }
type Text = (typeof words)[keyof typeof words]
const reason = (value: unknown): ErrorCode => errors.find((code) => value instanceof Error && value.message === code) ?? 'unavailable'

export function SpaceAccount({ view, project }: Props) {
  const { i18n } = useTranslation()
  const locale = i18n.language === 'zh-CN' ? 'zh-CN' : 'en'
  const text = words[locale]
  if (!view.current)
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {text.forbidden}
      </p>
    )
  return (
    <Account
      key={JSON.stringify([view.user.id, view.current.id, project?.id])}
      view={view}
      project={project}
      slug={view.current.slug}
      text={text}
      locale={locale}
    />
  )
}

function Account({ project, slug, text, locale }: Props & { slug: string; text: Text; locale: string }) {
  const [revision, refresh] = useState(0)
  const [result, setResult] = useState<Result | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [action, setAction] = useState<'rename' | 'revokeOthers' | null>(null)
  const [message, setMessage] = useState<'saved' | 'revoked' | null>(null)
  const [error, setError] = useState<ErrorCode | 'invalidName' | null>(null)
  const [confirming, setConfirming] = useState(false)
  const id = project?.id
  const key = JSON.stringify([slug, id, revision])

  useEffect(() => {
    let active = true
    void spaceRequest<Data>('account', { slug, op: 'view', ...(id ? { id } : {}) }).then(
      (data) => {
        if (active) setResult({ key, data })
      },
      (failure) => {
        if (active) setResult({ key, error: reason(failure) })
      },
    )
    return () => {
      active = false
    }
  }, [slug, id, key])

  const loaded = result?.key === key ? result : null
  const data = loaded && 'data' in loaded ? loaded.data : null
  const name = draft ?? data?.profile.name ?? ''
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data || action) return
    const value = name.trim()
    setMessage(null)
    if (!value || value.length > 80 || /[\u0000-\u001f\u007f]/u.test(value)) {
      setError('invalidName')
      return
    }
    setError(null)
    setAction('rename')
    try {
      const response = await spaceRequest<{ name: string }>('account', { slug, op: 'rename', name: value, ...(id ? { id } : {}) })
      setResult({ key, data: { ...data, profile: { ...data.profile, name: response.name } } })
      setDraft(null)
      setMessage('saved')
      window.dispatchEvent(new Event('orbit:profile'))
    } catch (failure) {
      setError(reason(failure))
    } finally {
      setAction(null)
    }
  }

  async function revokeOthers() {
    if (!data || action) return
    setAction('revokeOthers')
    setError(null)
    setMessage(null)
    try {
      await spaceRequest('account', { slug, op: 'revokeOthers', ...(id ? { id } : {}) })
      setConfirming(false)
      setMessage('revoked')
      refresh((n) => n + 1)
    } catch (failure) {
      setConfirming(false)
      setError(reason(failure))
      refresh((n) => n + 1)
    } finally {
      setAction(null)
    }
  }

  return (
    <section className="min-w-0 space-y-4" aria-labelledby="space-account-heading">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="space-account-heading" className="title">
            {text.title}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{text.scope}</p>
        </div>
      </header>
      {message && (
        <p role="status" className="text-sm text-muted-foreground">
          {text[message]}
        </p>
      )}
      {error && (
        <p id="space-account-error" role="alert" className="rounded-lg bg-error-soft p-3 text-sm text-foreground">
          {text[error]}
        </p>
      )}
      {!loaded && (
        <p role="status" className="text-sm text-muted-foreground">
          {text.loading}
        </p>
      )}
      {loaded && 'error' in loaded && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-muted-foreground">
            {text[loaded.error]}
          </p>
          <Button variant="outline" size="sm" onClick={() => refresh((n) => n + 1)}>
            {text.retry}
          </Button>
        </div>
      )}
      {data && (
        <>
          {data.preview && <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{text.preview}</p>}
          <Card>
            <CardHeader>
              <CardTitle>{text.profile}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="mb-4">
                <p className="text-sm text-muted-foreground">{text.email}</p>
                <p className="break-all text-sm font-medium">{data.profile.email}</p>
              </div>
              <form method="post" onSubmit={save} className="flex max-w-md flex-col gap-2" aria-busy={action === 'rename'}>
                <Label htmlFor="space-display-name">{text.name}</Label>
                <Input
                  id="space-display-name"
                  name="name"
                  value={name}
                  maxLength={80}
                  required
                  autoComplete="nickname"
                  onChange={(event) => {
                    setDraft(event.target.value)
                    setError(null)
                    setMessage(null)
                  }}
                  readOnly={!!action}
                  aria-invalid={error === 'invalidName' || undefined}
                  aria-describedby={error === 'invalidName' ? 'space-account-error' : undefined}
                />
                <Button type="submit" className="mt-1 self-start" disabled={!!action || name.trim() === data.profile.name}>
                  {action === 'rename' ? text.saving : text.save}
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{text.sessions}</CardTitle>
              <CardDescription>{text.confirmation}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {data.sessions.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b text-muted-foreground">
                        {[text.device, text.created, text.expires].map((title) => (
                          <th key={title} scope="col" className="px-2 py-2 font-medium">
                            {title}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.sessions.map((session) => (
                        <tr key={session.id} className="border-b last:border-b-0">
                          <th scope="row" className="px-2 py-2 font-medium">
                            {text[session.device]}
                            {session.current && (
                              <span className="ms-2 inline-block rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{text.current}</span>
                            )}
                          </th>
                          <td className="whitespace-nowrap px-2 py-2 tabular-nums">{date.format(session.created)}</td>
                          <td className="whitespace-nowrap px-2 py-2 tabular-nums">{date.format(session.expires)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{text.empty}</p>
              )}
              <Dialog
                open={confirming}
                onOpenChange={(open) => {
                  if (!action) setConfirming(open)
                }}
              >
                <DialogTrigger asChild>
                  <Button variant="outline" disabled={!!action || !data.sessions.some((session) => !session.current)}>
                    {text.revoke}
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{text.revoke}</DialogTitle>
                    <DialogDescription>{text.confirmation}</DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <Button variant="outline" disabled={!!action} onClick={() => setConfirming(false)}>
                      {text.cancel}
                    </Button>
                    <Button variant="destructive" disabled={!!action} onClick={() => void revokeOthers()}>
                      {action === 'revokeOthers' ? text.revoking : text.revoke}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </CardContent>
          </Card>
        </>
      )}
    </section>
  )
}
