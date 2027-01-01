/*
 * A project's deploy hooks, in Settings → Git: secret addresses that build a
 * branch's newest commit when they're called. Made and removed through the
 * control function (`deployHooksOp`); the list is read from the project's
 * file, so it draws without it. A new hook's address is shown once.
 */

import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
import { useId, useState } from 'react'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { Ellipsis, GitBranch, Loader2, Webhook } from 'lucide-react'
import { toast } from 'sonner'

import { CopyLink } from '#/components/protection'
import { SettingCard } from '#/components/settings'
import { ConfirmDialog } from '#/components/staged'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Skeleton } from '#/components/ui/skeleton'
import { deployHooksOp, q } from '#/lib/api'
import type { DeployHook } from '#/lib/data/types'
import { validBranch } from '#/lib/domains'
import { ago, dateTime, useNow } from '#/lib/format'
import { DEPLOY_HOOK_HOURLY, MAX_DEPLOY_HOOKS } from '#/lib/notify'
import { changesProjects, membersOnly, useRole } from '#/lib/roles'

const Code = ({ children }: { children: string }) => <code className="rounded-md bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{children}</code>

export function DeployHooksCard({ project, productionBranch }: { project: string; productionBranch: string | null }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const role = useRole()
  const may = changesProjects(role)
  const { data, isPending, error } = useQuery(q.deployHooks(project))
  const now = useNow(data?.now ?? Date.now(), 60_000)
  const hooks = data?.hooks
  const connected = hooks?.connected ?? !!productionBranch
  const [name, setName] = useState('')
  const [branch, setBranch] = useState(productionBranch ?? '')
  const [creating, setCreating] = useState(false)
  // Kept after the dialog closes, so it doesn't empty while it fades out.
  const [made, setMade] = useState<{ name: string; branch: string; url: string } | null>(null)
  const [showMade, setShowMade] = useState(false)
  const [removing, setRemoving] = useState<DeployHook | null>(null)

  const full = (hooks?.hooks.length ?? 0) >= MAX_DEPLOY_HOOKS
  const cleanName = name.trim()
  const cleanBranch = branch.trim()
  const branchErrorId = useId()
  const branchValid = validBranch(cleanBranch)
  const branchInvalid = !!cleanBranch && !branchValid
  const ready = connected && !full && !!cleanName && cleanName.length <= 100 && branchValid

  const create = async () => {
    if (!ready) return
    setCreating(true)
    try {
      const r = await deployHooksOp({ data: { op: 'create', project, name: cleanName, branch: cleanBranch } })
      if (!r.ok) {
        toast.error(t('deploy.hookCreateFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      const result = r.result as { url: string }
      setMade({ name: cleanName, branch: cleanBranch, url: result.url })
      setShowMade(true)
      setName('')
      await client.invalidateQueries({ queryKey: ['deploy-hooks', project] })
    } catch (e) {
      toast.error(t('deploy.hookCreateFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setCreating(false)
    }
  }

  const remove = async (hook: DeployHook) => {
    try {
      const r = await deployHooksOp({ data: { op: 'remove', project, id: hook.id } })
      if (!r.ok) {
        toast.error(t('deploy.hookRemoveFailed', { name: hook.name }), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return false
      }
      await client.invalidateQueries({ queryKey: ['deploy-hooks', project] })
      toast.success(t('deploy.hookRemoved', { name: hook.name }), { description: t('deploy.hookRemovedHint') })
    } catch (e) {
      toast.error(t('deploy.hookRemoveFailed', { name: hook.name }), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      return false
    }
  }

  return (
    <SettingCard
      title={t('deploy.deployHooks')}
      description={
        <>
          {t('deploy.hookDescription')}
        </>
      }
      hint={
        !may ? (
          membersOnly(role, t('deploy.manageHookAction'), t)
        ) : (
          <>
            <Trans t={t} i18nKey="deploy.hookLimits" values={{ hourly: DEPLOY_HOOK_HOURLY, max: MAX_DEPLOY_HOOKS }} components={{ arg: <Code>{""}</Code> }} />
          </>
        )
      }
    >
      {!connected && !isPending && <p className="mb-4 max-w-2xl text-sm text-muted-foreground">{t('deploy.hooksConnectGit')}</p>}
      {may && (
        <form
          className="flex max-w-2xl flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value.slice(0, 100))}
            placeholder={t('deploy.hookNamePlaceholder')}
            className="min-w-0 flex-1 basis-40"
            aria-label={t('deploy.hookName')}
            disabled={!connected || creating}
            autoComplete="off"
          />
          <InputGroup className="min-w-0 flex-1 basis-40">
            <InputGroupAddon>
              <GitBranch />
            </InputGroupAddon>
            <InputGroupInput
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder={productionBranch ?? 'main'}
              className="font-mono text-xs"
              aria-label={t('deploy.branch')}
              aria-invalid={branchInvalid}
              aria-describedby={branchInvalid ? branchErrorId : undefined}
              disabled={!connected || creating}
              autoComplete="off"
              spellCheck={false}
            />
          </InputGroup>
          <Button type="submit" size="sm" disabled={!ready || creating}>
            {creating && <Loader2 className="animate-spin" />}
            {t('deploy.createHook')}
          </Button>
          {branchInvalid && <p id={branchErrorId} className="basis-full text-xs text-error">{t('deploy.invalidBranch')}</p>}
        </form>
      )}
      {may && connected && full && <p className="mt-2 text-xs text-muted-foreground">{t('deploy.hookLimitReached', { limit: MAX_DEPLOY_HOOKS })}</p>}

      <div className={may ? 'mt-4' : undefined}>
        {error ? (
          <p className="text-sm text-error">{t('deploy.hookReadFailed', { error: localizeError((error as Error).message, i18n.language) })}</p>
        ) : isPending ? (
          <div className="max-w-2xl divide-y rounded-xl border">
            {['w-32', 'w-24'].map((w) => (
              <div key={w} className="flex items-center gap-3 px-4 py-3">
                <Skeleton className="size-4 rounded-full" />
                <Skeleton className={`h-4 ${w}`} />
                <Skeleton className="ml-auto h-3 w-20" />
              </div>
            ))}
          </div>
        ) : hooks && hooks.hooks.length > 0 ? (
          <ul className="max-w-2xl divide-y rounded-xl border">
            {hooks.hooks.map((h) => (
              <li key={h.id} className="flex items-center gap-3 px-4 py-2.5">
                <Webhook className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{h.name}</p>
                  <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <span className="flex min-w-0 items-center gap-1">
                      <GitBranch className="size-3 shrink-0" />
                      <span className="truncate font-mono">{h.branch}</span>
                    </span>
                    <span title={h.createdAt ? dateTime(h.createdAt, i18n.language) : undefined}>
                      · {h.createdAt
                        ? h.createdBy
                          ? t('deploy.hookCreatedAtBy', { when: ago(h.createdAt, now, i18n.language), name: h.createdBy })
                          : t('deploy.hookCreatedAt', { when: ago(h.createdAt, now, i18n.language) })
                        : h.createdBy
                          ? t('deploy.hookCreatedBy', { name: h.createdBy })
                          : t('deploy.hookCreated')}
                    </span>
                  </p>
                </div>
                {may && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={t('deploy.actionsFor', { name: h.name })}>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-40">
                      <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(h)}>
                        {t('deploy.remove')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            ))}
          </ul>
        ) : (
          connected && <p className="max-w-2xl rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">{t('deploy.noHooks')}</p>
        )}
      </div>

      <Dialog open={showMade} onOpenChange={setShowMade}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('deploy.hookCreatedTitle', { name: made?.name ?? '' })}</DialogTitle>
            <DialogDescription>{t('deploy.hookCreatedDescription', { branch: made?.branch ?? '' })}</DialogDescription>
          </DialogHeader>
          <code className="block rounded-lg border bg-muted/40 px-3 py-2.5 font-mono text-xs break-all">{made?.url}</code>
          <p className="text-xs text-muted-foreground">
            <Trans t={t} i18nKey="deploy.hookCurl" values={{ example: 'curl -X POST "<URL>"' }} components={{ command: <Code>{""}</Code>, arg: <Code>{""}</Code> }} />
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowMade(false)}>
              {t('deploy.done')}
            </Button>
            <CopyLink load={async () => made?.url ?? ''} label={t('deploy.copyUrl')} />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {removing && (
        <ConfirmDialog
          title={t('deploy.removeHookTitle', { name: removing.name })}
          description={t('deploy.removeHookDescription')}
          label={t('deploy.remove')}
          busy={t('deploy.removing')}
          destructive
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
    </SettingCard>
  )
}
