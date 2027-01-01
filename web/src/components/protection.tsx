import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Check, Copy, KeyRound, Link2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { SaveButton, SettingCard } from '#/components/settings'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Switch } from '#/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Textarea } from '#/components/ui/textarea'
import { addBypassSecret, changeProtection, fetchShareLink, q, removeBypassSecret, revokeShareLink, setProtectionPassword } from '#/lib/api'
import { say } from '#/lib/place'

type Scope = 'standard' | 'all' | 'off'
type OnScope = Exclude<Scope, 'off'>
type TrustedScope = 'standard' | 'all' | 'production'

const SCOPES: [OnScope, string, string][] = [
  ['standard', 'project.scopeStandard', 'project.scopeStandardDesc'],
  ['all', 'project.scopeAll', 'project.scopeAllDesc'],
]
const TRUSTED_SCOPES: [TrustedScope, string, string][] = [
  ['standard', 'project.scopeStandard', 'project.scopeTrustedStandard'],
  ['all', 'project.scopeAll', 'project.scopeTrustedAll'],
  ['production', 'project.scopeProduction', 'project.scopeTrustedProduction'],
]

/** A scope picker: the chosen one's name in the trigger, each one's reach in the list. */
function ScopeSelect<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, string, string][]; label: string }) {
  const { t } = useTranslation()
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger className="w-full max-w-64" aria-label={label}>
        <SelectValue>{t(options.find(([v]) => v === value)?.[1] ?? '')}</SelectValue>
      </SelectTrigger>
      <SelectContent className="max-w-sm">
        {options.map(([v, name, what]) => (
          <SelectItem key={v} value={v} className="items-start py-2">
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{t(name)}</span>
              <span className="text-xs whitespace-normal text-muted-foreground">{t(what)}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const lines = (text: string) =>
  text
    .split(/[\n,]/)
    .map((l) => l.trim())
    .filter(Boolean)

const when = (ms: number, language: string) => (ms ? new Date(ms).toLocaleDateString(language, { year: 'numeric', month: 'short', day: 'numeric' }) : '')

/**
 * Settings → Deployment Protection: who may open the project's deployments.
 * The routers apply a change within seconds, with no redeploy (except the
 * bypass secret's env var, which the next deploy gets).
 */
export function ProtectionCards({ project }: { project: string }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const { data } = useSuspenseQuery(q.protection(project))
  const p = data.protection
  // Sign-in is on when the project is protected and members may sign in; the
  // password alone (sign-in off) keeps the scope with members: false.
  const signInNow = p.scope !== 'off' && p.members !== false
  const [signIn, setSignIn] = useState(signInNow)
  const [scope, setScope] = useState<OnScope>(p.scope === 'off' ? 'standard' : p.scope)
  const [password, setPassword] = useState('')
  const [trusted, setTrusted] = useState((p.trusted_ips?.addresses ?? []).join('\n'))
  const [trustedScope, setTrustedScope] = useState<TrustedScope>(p.trusted_ips?.scope ?? 'standard')
  const [options, setOptions] = useState((p.options_paths ?? []).join('\n'))
  const [exceptions, setExceptions] = useState((p.exceptions ?? []).join('\n'))
  const [secretName, setSecretName] = useState('')
  const [secretEnv, setSecretEnv] = useState(data.bypassRows.length === 0)
  const [shown, setShown] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)

  const run = async (what: string, change: () => Promise<unknown>, done?: string) => {
    const labels: Record<string, string> = {
      'Authentication': t('project.protectionAuth'),
      'Password scope': t('project.protectionPasswordScope'),
      'Password': t('project.protectionPassword'),
      'Trusted IPs': t('project.protectionTrusted'),
      'OPTIONS Allowlist': t('project.protectionOptions'),
      'Exceptions': t('project.protectionExceptionsLabel'),
      'Bypass secret': t('project.protectionSecret'),
      'Share link': t('project.protectionShareLink'),
      'Sign out': t('nav.signOut'),
    }
    const setting = labels[what] ?? what
    setBusy(what)
    try {
      await change()
      await client.invalidateQueries({ queryKey: ['protection', project] })
      toast.success(done ?? t('project.settingSaved', { setting }), { description: say(t('project.protectionImmediateRouter'), t('project.protectionImmediate')) })
      return true
    } catch (e) {
      toast.error(t('project.settingFailed', { setting }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      return false
    } finally {
      setBusy(null)
    }
  }
  const patch = (what: string, change: Record<string, unknown>, done?: string) => run(what, () => changeProtection({ data: { project, patch: change } }), done)

  const trustedNow = (p.trusted_ips?.addresses ?? []).join('\n')
  return (
    <>
      <SettingCard
        title={t('project.protectionAuth')}
        description={t('project.protectionAuthDesc')}
        hint={
          !data.ready
            ? say(t('project.protectionSetupAws', { command: 'forkrail --aws protection setup --login <dashboard URL>' }), t('project.protectionSetupServer', { command: 'forkrail protection setup --login <dashboard URL>' }))
            : !data.own
              ? t('project.protectionDefault', { install: say(t('project.installAccount'), t('project.installServer')), scope: data.default === 'off' ? t('project.off') : t(SCOPES.find(([v]) => v === data.default)?.[1] ?? '') })
              : signIn
                ? t('project.protectionAuthHint')
                : undefined
        }
        action={
          <SaveButton
            busy={busy === 'Authentication'}
            dirty={signIn !== signInNow || (signIn && scope !== p.scope) || !data.own}
            onClick={() =>
              patch(
                'Authentication',
                signIn
                  ? { scope, members: true }
                  : // Off: the password, if set, keeps guarding the same deployments on its own.
                    data.password && p.scope !== 'off'
                    ? { scope: p.scope, members: false }
                    : { scope: 'off', members: true },
              )
            }
          />
        }
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <label className="flex items-center gap-2.5 text-sm font-medium">
            <Switch checked={signIn} onCheckedChange={setSignIn} aria-label={t('project.protectionRequire')} />
            {t('project.protectionRequire')}
          </label>
          {signIn && <ScopeSelect value={scope} onChange={setScope} options={SCOPES} label={t('project.protectionCovered')} />}
        </div>
      </SettingCard>

      <SettingCard
        title={t('project.protectionPasswordTitle')}
        description={t('project.protectionPasswordDesc')}
        hint={
          signInNow
            ? t('project.protectionPasswordScopeHint', { scope: t(SCOPES.find(([v]) => v === scope)?.[1] ?? '') }) + (data.password ? ' ' + t('project.protectionPasswordHint') : '')
            : data.password
              ? t('project.protectionPasswordHint')
              : undefined
        }
      >
        {!signInNow && (data.password || password) && (
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <ScopeSelect
              value={scope}
              onChange={(v) => {
                setScope(v)
                if (data.password) void patch('Password scope', { scope: v, members: false })
              }}
              options={SCOPES}
              label={t('project.protectionPasswordCovered')}
            />
          </div>
        )}
        {data.password && !changing ? (
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant="outline" className="h-7 px-2.5 text-sm font-normal">
              {t('project.on')}
            </Badge>
            <span className="text-sm text-muted-foreground">{t('project.protectionPasswordSet')}</span>
            <span className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setChanging(true)}>
                {t('project.protectionChangePassword')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  run(
                    'Password',
                    async () => {
                      await setProtectionPassword({ data: { project, password: null } })
                      // The password was the only way in: nothing is left to guard.
                      if (!signInNow) await changeProtection({ data: { project, patch: { scope: 'off', members: true } } })
                    },
                    t('project.protectionPasswordOff'),
                  )
                }
              >
                {t('project.turnOff')}
              </Button>
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={data.password ? t('project.protectionNewPassword') : t('project.protectionPasswordMin')}
              autoComplete="new-password"
              className="max-w-sm"
              aria-label={t('project.protectionPassword')}
            />
            <Button
              size="sm"
              disabled={password.length < 8 || !!busy}
              onClick={async () => {
                const turnOn = async () => {
                  await setProtectionPassword({ data: { project, password } })
                  // With sign-in off, the password is the only way in: protect its scope now.
                  if (!signInNow && !data.password) await changeProtection({ data: { project, patch: { scope, members: false } } })
                }
                if (await run('Password', turnOn, data.password ? t('project.protectionPasswordChanged') : t('project.protectionPasswordOn'))) {
                  setPassword('')
                  setChanging(false)
                }
              }}
            >
              {busy === 'Password' ? t('project.saving') : data.password ? t('project.protectionSavePassword') : t('project.turnOn')}
            </Button>
            {changing && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setChanging(false)
                  setPassword('')
                }}
              >
                {t('project.cancel')}
              </Button>
            )}
          </div>
        )}
      </SettingCard>

      <SettingCard
        title={t('project.protectionTrusted')}
        description={t('project.protectionTrustedDesc')}
        hint={t('project.protectionTrustedHint')}
        action={
          <span className="flex items-center gap-2">
            {p.trusted_ips && (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => patch('Trusted IPs', { trusted_ips: null }, t('project.protectionTrustedRemoved'))}>
                {t('project.remove')}
              </Button>
            )}
            <SaveButton
              busy={busy === 'Trusted IPs'}
              dirty={lines(trusted).length > 0 && (trusted.trim() !== trustedNow || trustedScope !== (p.trusted_ips?.scope ?? 'standard'))}
              onClick={() => patch('Trusted IPs', { trusted_ips: { scope: trustedScope, addresses: lines(trusted) } })}
            />
          </span>
        }
      >
        <div className="flex flex-col gap-3">
          <Textarea value={trusted} onChange={(e) => setTrusted(e.target.value)} placeholder={'203.0.113.0/24\n2001:db8::/32'} rows={3} className="max-w-lg font-mono text-xs" aria-label={t('project.protectionTrusted')} />
          {lines(trusted).length > 0 && <ScopeSelect value={trustedScope} onChange={setTrustedScope} options={TRUSTED_SCOPES} label={t('project.protectionTrustedCovered')} />}
        </div>
      </SettingCard>

      <SettingCard
        title={t('project.protectionOptions')}
        description={t('project.protectionOptionsDesc')}
        hint={t('project.protectionOptionsHint')}
        action={<SaveButton busy={busy === 'OPTIONS Allowlist'} dirty={options.trim() !== (p.options_paths ?? []).join('\n')} onClick={() => patch('OPTIONS Allowlist', { options_paths: lines(options) })} />}
      >
        <Textarea value={options} onChange={(e) => setOptions(e.target.value)} placeholder="/api/" rows={2} className="max-w-lg font-mono text-xs" aria-label={t('project.protectionOptionsPaths')} />
      </SettingCard>

      <SettingCard
        title={t('project.protectionExceptions')}
        description={t('project.protectionExceptionsDesc')}
        hint={t('project.protectionExceptionsHint')}
        action={<SaveButton busy={busy === 'Exceptions'} dirty={exceptions.trim() !== (p.exceptions ?? []).join('\n')} onClick={() => patch('Exceptions', { exceptions: lines(exceptions) })} />}
      >
        <Textarea value={exceptions} onChange={(e) => setExceptions(e.target.value)} placeholder={`${project}-git-staging.example.com`} rows={2} className="max-w-lg font-mono text-xs" aria-label={t('project.protectionExceptionsLabel')} />
      </SettingCard>

      <SettingCard
        title={t('project.protectionBypass')}
        description={
          <>
            {t('project.protectionBypassDesc', { header: 'x-forkrail-protection-bypass', cookie: 'x-forkrail-set-bypass-cookie: true', variable: 'FORKRAIL_AUTOMATION_BYPASS_SECRET' })}
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {data.bypassRows.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {data.bypassRows.map((r) => (
                <li key={r.hash} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                  <KeyRound className="size-4 text-muted-foreground" />
                  <span className="font-medium">{r.name || t('project.unnamed')}</span>
                  <span className="font-mono text-xs text-muted-foreground">{r.hash.slice(0, 12)}…</span>
                  {r.env && <Badge variant="outline">FORKRAIL_AUTOMATION_BYPASS_SECRET</Badge>}
                  <span className="ml-auto text-xs text-muted-foreground">{[r.createdBy, when(r.createdAt, i18n.language)].filter(Boolean).join(' · ')}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('project.protectionRemoveSecret')}
                    disabled={!!busy}
                    onClick={() => run('Bypass secret', () => removeBypassSecret({ data: { project, hash: r.hash } }), t('project.protectionSecretRemoved'))}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Input value={secretName} onChange={(e) => setSecretName(e.target.value)} placeholder={t('project.protectionSecretExample')} className="max-w-56" aria-label={t('project.protectionSecretName')} />
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={secretEnv} onCheckedChange={(v) => setSecretEnv(v === true)} />
              {t('project.protectionSecretEnv')}
            </label>
            <Button
              size="sm"
              disabled={!!busy}
              onClick={async () => {
                setBusy('Bypass secret')
                try {
                  const r = await addBypassSecret({ data: { project, name: secretName, env: secretEnv } })
                  setShown(r.secret)
                  setSecretName('')
                  await client.invalidateQueries({ queryKey: ['protection', project] })
                } catch (e) {
                  toast.error(t('project.protectionSecretFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
                } finally {
                  setBusy(null)
                }
              }}
            >
              {t('project.protectionAddSecret')}
            </Button>
          </div>
        </div>
      </SettingCard>

      <SettingCard title={t('project.protectionShareable')} description={t('project.protectionShareableDesc')} hint={data.shares.length ? undefined : t('project.protectionNoShares')}>
        {data.shares.length > 0 && (
          <ul className="divide-y rounded-lg border">
            {data.shares.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                <Link2 className="size-4 text-muted-foreground" />
                <span className="min-w-0 truncate font-mono text-xs">{s.host}</span>
                <span className="ml-auto text-xs text-muted-foreground">{[s.createdBy, when(s.createdAt, i18n.language)].filter(Boolean).join(' · ')}</span>
                <CopyLink load={async () => (await fetchShareLink({ data: { project, id: s.id } })).url} />
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('Share link', () => revokeShareLink({ data: { project, id: s.id } }), t('project.protectionRevoked'))}>
                  {t('project.revoke')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SettingCard>

      <SettingCard
        danger
        title={t('project.protectionSignEveryoneOut')}
        description={t('project.protectionSignOutDesc')}
        action={
          <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => patch('Sign out', { sign_out: true }, t('project.protectionSignedOut'))}>
            {t('project.protectionSignEveryoneOut')}
          </Button>
        }
      />

      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('project.protectionYourSecret')}</DialogTitle>
            <DialogDescription>{t('project.protectionCopyNow')}</DialogDescription>
          </DialogHeader>
          <code className="block rounded-lg border bg-muted/40 px-3 py-2.5 font-mono text-sm break-all">{shown}</code>
          <DialogFooter>
            <CopyLink load={async () => shown ?? ''} label={t('project.protectionCopySecret')} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** A button that copies what `load` gives. */
export function CopyLink({ load, label }: { load: () => Promise<string>; label?: string }) {
  const { t, i18n } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(await load())
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch (e) {
          toast.error(t('project.copyFailed'), { description: localizeError((e as Error).message, i18n.language) })
        }
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? t('project.copied') : label ?? t('project.copyLink')}
    </Button>
  )
}
