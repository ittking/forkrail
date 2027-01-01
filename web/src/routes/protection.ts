import { createFileRoute } from '@tanstack/react-router'

import { GITHUB } from '#/components/logos'
import { cookie, detect, preference, type Locale } from '#/i18n/detect'
import createMessages from '#/i18n/modules/create.json'
import { onServer } from '#/lib/place'

/**
 * Where the routers send a browser that may not open a protected deployment
 * yet: `/protection?host=<host>&path=<path>`. Not behind the sign-in gate. A
 * team member who is signed in goes straight back, with a token the router
 * keeps as a cookie for that host; anyone else gets a page with the ways in
 * the project offers: sign in with GitHub, the password, or neither (ask for a
 * link). A small page of its own, so it works before any script loads.
 */

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function back(location: string) {
  return new Response(null, { status: 303, headers: { location, 'cache-control': 'no-store' } })
}

const GITHUB_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="${GITHUB}"/></svg>`
// forkrail's logo, as in components/common.tsx: its squares only, in the text's colour, beside the name.
const MARK = '<svg class="logo" viewBox="0 0 96.9 96.9" fill="currentColor" aria-hidden="true"><rect x="0" y="0" width="20.76" height="20.76" rx="4.04"/><rect x="25.38" y="0" width="20.76" height="20.76" rx="4.04"/><rect x="50.76" y="0" width="20.76" height="20.76" rx="4.04"/><rect x="76.14" y="0" width="20.76" height="20.76" rx="4.04"/><rect x="0" y="25.38" width="20.76" height="20.76" rx="4.04"/><rect x="25.38" y="25.38" width="20.76" height="20.76" rx="4.04"/><rect x="76.14" y="25.38" width="20.76" height="20.76" rx="4.04"/><rect x="0" y="50.76" width="20.76" height="20.76" rx="4.04"/><rect x="50.76" y="50.76" width="20.76" height="20.76" rx="4.04"/><rect x="0" y="76.14" width="20.76" height="20.76" rx="4.04"/><rect x="76.14" y="76.14" width="20.76" height="20.76" rx="4.04"/></svg>'

/** The host on one line: long ones end in an ellipsis, the whole name on hover. */
const hostChip = (host: string) => `<div class="host" title="${escape(host)}"><span class="dot"></span><span class="name">${escape(host)}</span></div>`

function requestLocale(request: Request): Locale {
  const cookies = request.headers.get('cookie')?.split(';') ?? []
  const saved = cookies.map((part) => part.trim()).find((part) => part.startsWith(`${cookie}=`))
  const choice = preference(saved?.slice(cookie.length + 1))
  return choice === 'auto' ? detect(request.headers.get('accept-language') ?? undefined) : choice
}

type Message = keyof typeof createMessages

function message(locale: Locale, key: Message) {
  return createMessages[key][locale === 'zh-CN' ? 1 : 0]
}

function htmlMessage(locale: Locale, key: Message, markup: Record<string, string> = {}) {
  // Only caller-created, escaped markup may fill a placeholder.
  return escape(message(locale, key)).replace(/{{(\w+)}}/g, (_, name: string) => markup[name] ?? '')
}

function page(locale: Locale, body: string, status = 200) {
  const html = `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${htmlMessage(locale, 'protectionTitle')}</title><style>
:root{--bg:#fafafa;--card:#fff;--fg:#17171c;--muted:#62626f;--line:#e4e4ea;--soft:#f1f1f4;--signal:#5b5bd6;--error:#c4314b;--btn:#17171c;--btn-fg:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#0b0b10;--card:#14141b;--fg:#ededf2;--muted:#a3a3b3;--line:#2a2a35;--soft:#1c1c25;--signal:#8b8bf0;--error:#ff6b81;--btn:#ededf2;--btn-fg:#0b0b10}}
*{box-sizing:border-box}html,body{height:100%}
body{margin:0;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
header{display:flex;align-items:center;gap:10px;padding:20px 24px;font-weight:650;letter-spacing:-.01em}
.logo{width:20px;height:20px;flex:none}
main{flex:1;display:flex;align-items:center;justify-content:center;padding:24px 16px 72px}
.box{width:100%;max-width:400px;text-align:center}
.lock{width:44px;height:44px;margin:0 auto 18px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--soft);border:1px solid var(--line);color:var(--muted)}
h1{font-size:28px;line-height:1.2;letter-spacing:-.025em;margin:0 0 10px;font-weight:700}
p{margin:0 0 22px;color:var(--muted)}
.host{display:flex;align-items:center;gap:8px;max-width:100%;margin:0 auto 28px;padding:7px 12px;border:1px solid var(--line);border-radius:999px;background:var(--card);width:fit-content}
.host .dot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--signal)}
.host .name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace}
a.button,button{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:46px;padding:0 16px;border-radius:10px;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;transition:opacity .15s}
a.button:hover,button:hover{opacity:.88}
a.button{background:var(--card);color:var(--fg);border:1px solid var(--line)}
button{background:var(--btn);color:var(--btn-fg);border:0}
input{width:100%;height:46px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit;margin-bottom:10px;outline:none}
input:focus{border-color:var(--signal);box-shadow:0 0 0 3px color-mix(in srgb,var(--signal) 22%,transparent)}
.or{display:flex;align-items:center;gap:12px;color:var(--muted);font-size:13px;margin:22px 0}.or::before,.or::after{content:"";flex:1;border-top:1px solid var(--line)}
.error{color:var(--error);margin:-2px 0 12px;font-size:14px;text-align:left}
.note{margin:22px 0 0;font-size:13px}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--fg);word-break:break-all}
a{color:var(--fg)}
footer{padding:0 24px 22px;text-align:center;font-size:12px;color:var(--muted)}</style></head>
<body><header>${MARK}Forkrail</header><main><div class="box">${body}</div></main><footer>${htmlMessage(locale, 'protectionFooter')}</footer></body></html>`
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-language': locale, vary: 'Accept-Language, Cookie', 'x-frame-options': 'DENY' } })
}

const LOCK = '<div class="lock"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div>'

async function answer(request: Request, locale: Locale): Promise<Response> {
  const t = (key: Message, markup?: Record<string, string>) => htmlMessage(locale, key, markup)
  let error: Message | undefined
  // Sample data signs nobody in (everyone is a made-up owner): no real deployment's way in from it.
  if (process.env.FORKRAIL_DATA === 'sample') return new Response(`${message(locale, 'protectionNotFound')}\n`, { status: 404, headers: { 'content-language': locale, vary: 'Accept-Language, Cookie' } })
  const url = new URL(request.url)
  const form = request.method === 'POST' ? await request.formData().catch(() => null) : null
  const field = (name: string) => (form?.get(name) as string | null) ?? url.searchParams.get(name)
  const p = await import('../server/protection.ts')
  const host = (field('host') ?? '').slice(0, 300)
  const path = p.safePath(field('path')?.slice(0, 4000))
  const access = host ? await p.hostAccess(host) : null
  if (!access) return page(locale, `<h1>${t('protectionNoDeployment')}</h1><p>${t('protectionUnknownHost', { host: `<code>${escape(host)}</code>` })}</p>`, 404)
  const there = `https://${access.at}${path}`
  // Nothing to sign in to here: open, or kept to trusted addresses (which no sign-in changes).
  if (!access.auth) return back(there)
  if (!access.ready) {
    const command = onServer ? 'forkrail upgrade' : 'forkrail --aws protection setup'
    return page(locale, `<h1>${t('protectionNotReady')}</h1><p>${t(onServer ? 'protectionNeedKeyServer' : 'protectionNeedKeyAws', { command: `<code>${command}</code>` })}</p>`, 503)
  }
  // Access works only in the browser that began the sign-in at the deployment: without its nonce's
  // hash (an old link, a bookmark) there's nothing to tie a token to, so it starts over there. A
  // link, not a redirect, so nothing can loop.
  const nh = p.nonceHash(field('nh'))
  if (!nh) return page(locale, `<h1>${t('protectionReopen')}</h1><p>${t('protectionInvalidLink')} <a href="${escape(there)}">${t('protectionOpenHost', { host: `<code>${escape(access.at)}</code>` })}</a></p>`, 400)

  if (request.method === 'POST') {
    // A form from this page only: a password is never taken from another site's.
    const origin = request.headers.get('origin')
    if (origin && origin !== url.origin && !(request.headers.get('x-forwarded-host') && origin === `https://${request.headers.get('x-forwarded-host')}`)) {
      return page(locale, `<h1>${t('refused')}</h1><p>${t('protectionOrigin')}</p>`, 403)
    }
    const r = await p.passwordEntry(access, String(form?.get('password') ?? ''), request.headers.get('x-real-ip'), path, nh)
    if (r.ok) return back(r.url)
    error = r.error === 'none' ? undefined : r.error === 'wrong' ? 'protectionPasswordWrong' : r.error === 'tries' ? 'protectionPasswordTries' : 'protectionPasswordFailed'
  } else {
    const viewer = await (await import('../server/auth.ts')).signedIn(request)
    if (viewer) {
      const entry = await p.memberEntry(access, viewer.login, path, nh)
      if (entry) return back(entry)
    }
  }

  const self = `/protection?host=${encodeURIComponent(access.host)}&path=${encodeURIComponent(path)}&nh=${nh}`
  const hasPassword = access.passwordVersion !== null
  const signIn = hasPassword
    ? (onServer ? 'protectionSignInOrPassword' : 'protectionGithubOrPassword')
    : (onServer ? 'protectionServerOnly' : 'protectionGithubOnly')
  const ways = access.members ? signIn : hasPassword ? 'protectionEnterPassword' : 'protectionPrivate'
  const parts = [`${LOCK}<h1>${t('protectionSignInTitle')}</h1><p>${t(ways)}</p>${hostChip(access.at)}`]
  // Straight to GitHub: the dashboard's own sign-in page would be one more step saying the same.
  // A server may have no GitHub App: its page has the ways there are.
  if (access.members) parts.push(onServer ? `<a class="button" href="/sign-in?next=${encodeURIComponent(self)}">${t('protectionSignIn')}</a>` : `<a class="button" href="/auth/github?next=${encodeURIComponent(self)}">${GITHUB_ICON}${t('protectionContinueGithub')}</a>`)
  if (access.passwordVersion !== null) {
    if (access.members) parts.push(`<div class="or">${t('protectionOr')}</div>`)
    parts.push(`<form method="post" action="/protection"><input type="hidden" name="host" value="${escape(access.host)}"><input type="hidden" name="path" value="${escape(path)}"><input type="hidden" name="nh" value="${nh}">
<input type="password" name="password" placeholder="${t('protectionPassword')}" aria-label="${t('protectionPassword')}" autocomplete="current-password" required autofocus>${error ? `<div class="error" role="alert">${t(error)}</div>` : ''}<button type="submit">${t('continue')}</button></form>`)
  }
  if (!access.members && access.passwordVersion === null) parts.push(`<p class="note">${t('protectionAskLink')}</p>`)
  return page(locale, parts.join(''), error ? 401 : 200)
}

const handle = async ({ request }: { request: Request }) => {
  const locale = requestLocale(request)
  try {
    return await answer(request, locale)
  } catch (e) {
    console.error(`protection: ${(e as Error).stack ?? (e as Error).message}`)
    return page(locale, `<h1>${htmlMessage(locale, 'protectionFailure')}</h1><p>${htmlMessage(locale, 'protectionCheckFailed')}</p>`, 500)
  }
}

export const Route = createFileRoute('/protection')({
  server: { handlers: { GET: handle, POST: handle } },
})
