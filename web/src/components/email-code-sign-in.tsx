import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Inbox, LoaderCircle } from 'lucide-react'

import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { spaceRequest } from '#/lib/spaces'

const PREVIEW_EMAIL = 'owner@example.test'
const SIX_DIGITS = /^[0-9]{6}$/

const strings = {
  en: {
    email: 'Email address',
    send: 'Send sign-in code',
    sending: 'Sending code…',
    code: '6-digit sign-in code',
    sent: 'Enter the code sent to',
    resend: 'Resend code',
    resent: 'A new code was requested.',
    retry: (seconds: number) => `Resend in ${seconds}s`,
    change: 'Change email',
    previewInbox: 'Local test inbox',
    previewHint: 'For local testing, try',
    fill: 'Fill in code',
    invalid_email: 'Enter a valid email address.',
    invalid_code: 'That code is incorrect or expired. Check your email or request a new code.',
    rate_limited: 'Too many attempts. Wait a moment before trying again.',
    mail_unavailable: 'Email delivery is temporarily unavailable. Try again later.',
    forbidden: 'This email address isn’t authorized to sign in. Ask a workspace administrator for access.',
    unknown: 'Couldn’t complete sign-in. Please try again.',
  },
  'zh-CN': {
    email: '邮箱地址',
    send: '发送登录验证码',
    sending: '正在发送验证码…',
    code: '6 位登录验证码',
    sent: '请输入发送到以下邮箱的验证码',
    resend: '重新发送',
    resent: '已请求发送新验证码。',
    retry: (seconds: number) => `${seconds} 秒后可重发`,
    change: '更换邮箱',
    previewInbox: '本地测试收件箱',
    previewHint: '本地测试可使用',
    fill: '填入验证码',
    invalid_email: '请输入有效的邮箱地址。',
    invalid_code: '验证码不正确或已过期。请检查邮件，或重新获取验证码。',
    rate_limited: '尝试次数过多，请稍等片刻再试。',
    mail_unavailable: '邮件服务暂时不可用，请稍后再试。',
    forbidden: '此邮箱没有登录权限，请联系工作区管理员获取访问权限。',
    unknown: '登录未能完成，请重试。',
  },
}

const errorCodes = ['invalid_email', 'invalid_code', 'rate_limited', 'mail_unavailable', 'forbidden'] as const
type ErrorCode = (typeof errorCodes)[number] | 'unknown'

function errorCode(cause: unknown): ErrorCode {
  return errorCodes.find(code => cause instanceof Error && cause.message === code) ?? 'unknown'
}

function isPreviewMail() {
  return document.documentElement.dataset.previewMail === 'true'
}

function navigateAfterSignIn(next: string) {
  if (typeof next === 'string' && next.startsWith('/') && !next.startsWith('//')) {
    const url = new URL(next, window.location.origin)
    if (url.origin === window.location.origin) {
      window.location.assign(url.href)
      return
    }
  }
  window.location.assign('/workspaces')
}

export function EmailCodeSignIn({ next }: { next?: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language === 'zh-CN' ? 'zh-CN' : 'en'
  const text = strings[locale]
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<ErrorCode | null>(null)
  const [resent, setResent] = useState(false)
  const [pending, setPending] = useState<'send' | 'verify' | null>(null)
  const [preview, setPreview] = useState(false)
  const [previewCode, setPreviewCode] = useState<string | null>(null)
  const [retryUntil, setRetryUntil] = useState(0)
  const [seconds, setSeconds] = useState(0)
  const emailInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const focusEmail = useRef(false)
  const busy = useRef(false)

  useEffect(() => {
    setPreview(isPreviewMail())
  }, [])

  useEffect(() => {
    if (sentTo) codeInput.current?.focus()
    else if (focusEmail.current) {
      focusEmail.current = false
      emailInput.current?.focus()
    }
  }, [sentTo])

  useEffect(() => {
    if (!retryUntil) return
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((retryUntil - Date.now()) / 1000))
      setSeconds(remaining)
      if (!remaining) setRetryUntil(0)
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [retryUntil])

  async function send(address: string, isResend = false) {
    if (busy.current || (isResend && retryUntil > Date.now())) return
    busy.current = true
    setPending('send')
    setError(null)
    setResent(false)
    try {
      const result = await spaceRequest<{ previewCode?: string; retryAfter?: number }>('send', { email: address, locale })
      setSentTo(address)
      setCode('')
      setPreviewCode(isPreviewMail() && typeof result.previewCode === 'string' && SIX_DIGITS.test(result.previewCode) ? result.previewCode : null)
      const delay = typeof result.retryAfter === 'number' && Number.isFinite(result.retryAfter)
        ? Math.max(0, Math.ceil(result.retryAfter))
        : 0
      setSeconds(delay)
      setRetryUntil(delay ? Date.now() + delay * 1000 : 0)
      if (isResend) {
        setResent(true)
        codeInput.current?.focus()
      }
    } catch (cause) {
      setError(errorCode(cause))
    } finally {
      busy.current = false
      setPending(null)
    }
  }

  function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!email.trim() || !emailInput.current?.validity.valid) {
      setError('invalid_email')
      emailInput.current?.focus()
      return
    }
    void send(email.trim())
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!sentTo || busy.current) return
    if (!SIX_DIGITS.test(code.trim())) {
      setError('invalid_code')
      codeInput.current?.focus()
      return
    }
    busy.current = true
    setPending('verify')
    setError(null)
    setResent(false)
    try {
      const result = await spaceRequest<{ next: string }>('verify', { email: sentTo, code: code.trim(), next: next ?? '/workspaces' })
      navigateAfterSignIn(result.next)
    } catch (cause) {
      setError(errorCode(cause))
      codeInput.current?.focus()
      busy.current = false
      setPending(null)
    }
  }

  function changeEmail() {
    focusEmail.current = true
    setSentTo(null)
    setCode('')
    setPreviewCode(null)
    setError(null)
    setResent(false)
    setRetryUntil(0)
    setSeconds(0)
  }

  const errorMessage = error && (
    <p id="email-sign-in-error" role="alert" className="rounded-lg bg-error-soft px-3 py-2.5 text-sm text-foreground ring-1 ring-error/25">
      {text[error]}
    </p>
  )

  return sentTo ? (
    <form method="post" noValidate onSubmit={submitCode} aria-busy={pending !== null} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <p id="sign-in-code-hint" className="text-sm text-muted-foreground">
          {text.sent} <bdi className="break-all font-medium text-foreground">{sentTo}</bdi>
        </p>
        <Label htmlFor="sign-in-code">{text.code}</Label>
        <Input ref={codeInput} id="sign-in-code" name="code" required inputMode="numeric" autoComplete="one-time-code"
          autoCapitalize="none" spellCheck={false} maxLength={6} readOnly={pending !== null}
          value={code} onChange={event => { setCode(event.target.value); setError(null) }}
          aria-invalid={error === 'invalid_code' || undefined}
          aria-describedby={error ? 'sign-in-code-hint email-sign-in-error' : 'sign-in-code-hint'}
          className="font-mono tracking-widest" />
      </div>
      {errorMessage}
      {preview && previewCode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/50 p-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Inbox aria-hidden="true" className="size-4" />
              {text.previewInbox}
            </div>
            <code className="break-all text-sm text-foreground">{previewCode}</code>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={pending !== null}
            onClick={() => { setCode(previewCode); setError(null); codeInput.current?.focus() }}>
            {text.fill}
          </Button>
        </div>
      )}
      <Button type="submit" className="w-full" disabled={pending !== null}>
        {pending === 'verify' && <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
        {pending === 'verify' ? t('auth.signing') : t('auth.signIn')}
      </Button>
      <p role="status" className="sr-only">{resent ? text.resent : ''}</p>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <Button type="button" variant="ghost" size="sm" disabled={pending !== null} onClick={changeEmail}>
          <ArrowLeft aria-hidden="true" />{text.change}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={pending !== null || seconds > 0} onClick={() => void send(sentTo, true)}>
          {pending === 'send' ? text.sending : seconds ? text.retry(seconds) : text.resend}
        </Button>
      </div>
    </form>
  ) : (
    <form method="post" noValidate onSubmit={submitEmail} aria-busy={pending !== null} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="sign-in-email">{text.email}</Label>
        <Input ref={emailInput} id="sign-in-email" name="email" type="email" required autoComplete="email"
          autoCapitalize="none" spellCheck={false} maxLength={254} readOnly={pending !== null}
          value={email} onChange={event => { setEmail(event.target.value); setError(null) }}
          aria-invalid={error === 'invalid_email' || undefined}
          aria-describedby={[preview ? 'preview-email-hint' : '', error ? 'email-sign-in-error' : ''].filter(Boolean).join(' ') || undefined} />
        {preview && (
          <p id="preview-email-hint" className="text-xs text-muted-foreground">
            {text.previewHint} <code className="text-foreground">{PREVIEW_EMAIL}</code>
          </p>
        )}
      </div>
      {errorMessage}
      <Button type="submit" className="w-full" disabled={pending !== null}>
        {pending === 'send' && <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
        {pending === 'send' ? text.sending : text.send}
      </Button>
    </form>
  )
}
