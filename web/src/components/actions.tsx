/*
 * Promote, roll back and redeploy, each behind a dialog that says what will
 * happen. They run through forkrail's control function (server/control.ts); on
 * success every query is fetched again, and a new deployment opens.
 */

import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { cancelDeployment, fetchRedeploys, promoteDeployment, redeployDeployment, removeDeployment, rollbackProject } from '#/lib/api'
import type { Deployment } from '#/lib/data/types'
import { ago } from '#/lib/format'
import { cantDo, useRole } from '#/lib/roles'
import { onServer } from '#/lib/place'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { useProjectName } from './project-name'

export type DeploymentAction = 'promote' | 'rollback' | 'redeploy' | 'cancel' | 'delete'

/** A deployment's menus open one of these; render `dialogs` once beside them. */
export function useDeploymentActions() {
  const { t } = useTranslation()
  const [open, setOpen] = useState<{ kind: DeploymentAction; d: Deployment } | null>(null)
  const close = () => setOpen(null)
  const role = useRole()
  const refusal = open ? cantDo(role, open.kind, open.d, t) : null
  const dialogs = !open ? null : refusal ? (
    <RefusedDialog kind={open.kind} why={refusal} onClose={close} />
  ) : open.kind === 'promote' ? (
    <PromoteDialog d={open.d} onClose={close} />
  ) : open.kind === 'rollback' ? (
    <RollbackDialog d={open.d} onClose={close} />
  ) : open.kind === 'cancel' ? (
    <CancelDialog d={open.d} onClose={close} />
  ) : open.kind === 'delete' ? (
    <DeleteDialog d={open.d} onClose={close} />
  ) : (
    <RedeployDialog d={open.d} onClose={close} />
  )
  const openAction = useCallback((kind: DeploymentAction, d: Deployment) => setOpen({ kind, d }), [])
  return { open: openAction, dialogs }
}

/**
 * For a button that outlives what offered it, such as a toast's "Redeploy production": the card
 * that saved may be gone by the time it's clicked (made again after the save, or the page left),
 * and its dialogs with it. This opens the dialog in `DeploymentActionHost`, rendered once in the
 * dashboard's layout, so the button works wherever the toast is.
 */
let openInHost: ((kind: DeploymentAction, d: Deployment) => void) | null = null

export function openDeploymentAction(kind: DeploymentAction, d: Deployment) {
  openInHost?.(kind, d)
}

/** Where `openDeploymentAction` opens its dialogs: once, in the dashboard's layout. */
export function DeploymentActionHost() {
  const { open, dialogs } = useDeploymentActions()
  useEffect(() => {
    openInHost = open
    return () => {
      if (openInHost === open) openInHost = null
    }
  }, [open])
  return dialogs
}

/**
 * What a deployment that isn't production offers: promote for a preview or a
 * production deployment newer than production (published with --skip-domain),
 * rollback for an older one. Null for production itself.
 */
export function productionMove(d: Deployment, current: Deployment | undefined): DeploymentAction | null {
  if (d.current || d.status !== 'ready') return null
  if (d.target === 'preview') return 'promote'
  return current && d.createdAt < current.createdAt ? 'rollback' : 'promote'
}

/**
 * A build published again is answered only once it's published (about 10 seconds), but its new
 * deployment is recorded as building as it starts, with a log its page shows live. While `asked`
 * runs, this looks for that deployment: its id once it's there, or null if `asked` is answered
 * first (or it can't be looked for), and then the answer opens it as before.
 */
function recordedFirst(d: Deployment, asked: Promise<unknown>): Promise<string | null> {
  const clicked = Date.now()
  let answered = false
  const answer = asked.then(
    () => null,
    () => null,
  )
  void answer.then(() => (answered = true))
  const look = async () => {
    while (!answered) {
      await new Promise((r) => setTimeout(r, 750))
      if (answered) break
      const r = await fetchRedeploys({ data: { project: d.project, of: d.id } }).catch(() => null)
      if (!r) return answer
      // The click by the server's clock (which recorded it), at most a round trip early: a
      // redeploy of `d` since then is this one.
      const since = clicked + (r.now - Date.now()) - 2_000
      const made = r.redeploys.find((x) => x.createdAt >= since)
      if (made) return made.id
    }
    return null
  }
  return Promise.race([answer, look()])
}

/** After a change: fetch everything again (in the background), and open the deployment it made, if any. */
function useDone() {
  const client = useQueryClient()
  const navigate = useNavigate()
  return async (project: string, opened?: string) => {
    void client.invalidateQueries()
    if (opened) await navigate({ to: '/projects/$project/deployments/$id', params: { project, id: opened } })
  }
}

function ActionDialog({ title, description, working, onClose, actions }: { title: ReactNode; description: ReactNode; working: boolean; onClose: () => void; actions: ReactNode }) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={!working}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">{description}</div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={working}>
            {t('deploy.cancel')}
          </Button>
          {actions}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** A button's label, or a spinner and what's happening while it runs. */
function Busy({ busy, label, children }: { busy: boolean; label: string; children: ReactNode }) {
  return busy ? (
    <>
      <Loader2 className="animate-spin" />
      {label}
    </>
  ) : (
    children
  )
}

const Id = ({ children }: { children: ReactNode }) => <code className="rounded-md bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{children}</code>

function failed(title: string, error: string, language: string) {
  toast.error(title, { description: localizeError(error, language), duration: 15_000 })
}

const TITLES: Record<DeploymentAction, string> = { promote: 'deploy.promoteProduction', rollback: 'deploy.rollback', redeploy: 'deploy.redeploy', cancel: 'deploy.cancelDeployment', delete: 'deploy.deleteDeployment' }

/** Whether a deployment can be deleted: anything but production, once it isn't building. */
export function deletable(d: Deployment) {
  return !d.current && d.status !== 'building' && d.status !== 'queued'
}

/** In place of an action the asker's role doesn't allow: why, before anything is asked. */
function RefusedDialog({ kind, why, onClose }: { kind: DeploymentAction; why: string; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(TITLES[kind])}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>{why}</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('deploy.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function PromoteDialog({ d, onClose }: { d: Deployment; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const done = useDone()
  const name = useProjectName(d.project)
  const [differs, setDiffers] = useState<string[] | null>(null)
  const [working, setWorking] = useState<'refuse' | 'keep' | 'republish' | null>(null)
  // With production's variables: its source built again in the builder (as a production
  // redeploy), whose page opens at once and shows the build; production switches once it's ready.
  const rebuild = async () => {
    setWorking('republish')
    try {
      const r = await redeployDeployment({ data: { id: d.id, production: true } })
      if (!r.ok) return failed(t('deploy.promoteFailed'), r.error, i18n.language)
      toast.success(t('deploy.deploymentBuilding', { name, id: r.result.id }), { description: t('deploy.promoteBuildingSource', { id: d.id }) })
      onClose()
      await done(d.project, r.result.id)
    } catch (e) {
      failed(t('deploy.promoteFailed'), (e as Error).message, i18n.language)
    } finally {
      setWorking(null)
    }
  }
  // A build made where it was deployed from has no source here: its build is published again with
  // production's variables. The dialog closes at once, and the new deployment's page opens as soon as
  // it's recorded, while it publishes.
  const republish = () => {
    onClose()
    const id = toast.loading(t('deploy.publishingForProduction', { name, id: d.id }), { description: t('deploy.promotePublishTiming') })
    const asked = promoteDeployment({ data: { id: d.id, previewEnv: 'republish' } })
    let opened = false
    void recordedFirst(d, asked).then((made) => {
      if (made) {
        opened = true
        void done(d.project, made)
      }
    })
    void asked
      .then(async (r) => {
        if (!r.ok) return toast.error(t('deploy.promoteFailed'), { id, description: localizeError(r.error, i18n.language), duration: 15_000 })
        const fresh = r.result.kind === 'republished' ? r.result.id : undefined
        toast.success(t('deploy.productionIs', { name, id: fresh ?? d.id }), { id, description: t('deploy.promotedBuild', { id: d.id }) })
        await done(d.project, opened ? undefined : fresh)
      })
      .catch((e) => toast.error(t('deploy.promoteFailed'), { id, description: localizeError((e as Error).message, i18n.language), duration: 15_000 }))
  }
  const run = async (previewEnv: 'refuse' | 'keep' | 'republish') => {
    if (previewEnv === 'republish') return d.rebuilds ? rebuild() : republish()
    setWorking(previewEnv)
    try {
      const r = await promoteDeployment({ data: { id: d.id, previewEnv } })
      if (!r.ok) {
        if (r.code === 'preview_env_differs') setDiffers(r.keys ?? [])
        else failed(t('deploy.promoteFailed'), r.error, i18n.language)
        return
      }
      const fresh = r.result.kind === 'republished' ? r.result.id : undefined
      toast.success(t('deploy.productionIs', { name, id: fresh ?? d.id }), {
        description: fresh ? t('deploy.promotedBuild', { id: d.id }) : t('deploy.productionDomainsSwitch'),
      })
      onClose()
      await done(d.project, fresh)
    } catch (e) {
      failed(t('deploy.promoteFailed'), (e as Error).message, i18n.language)
    } finally {
      setWorking(null)
    }
  }
  if (differs) {
    return (
      <ActionDialog
        title={t('deploy.productionVariablesDiffer')}
        working={!!working}
        onClose={onClose}
        description={
          <>
            <p>
              <Trans t={t} i18nKey="deploy.differentEnvKeys" values={{ id: d.id }} components={{ id: <Id children={null} /> }} />
            </p>
            <p className="flex flex-wrap gap-1.5">
              {differs.map((k) => (
                <Id key={k}>{k}</Id>
              ))}
            </p>
            {d.rebuilds ? (
              <p>
                {t('deploy.promoteRebuildExplanation')}
              </p>
            ) : (
              <p>
                {t('deploy.promoteRepublishExplanation')}
              </p>
            )}
          </>
        }
        actions={
          <>
            <Button variant="outline" disabled={!!working} onClick={() => run('keep')}>
              <Busy busy={working === 'keep'} label={t('deploy.promoting')}>
                {t('deploy.usePreviewVariables')}
              </Busy>
            </Button>
            <Button disabled={!!working} onClick={() => run('republish')}>
              <Busy busy={working === 'republish'} label={t('deploy.starting')}>
                {d.rebuilds ? t('deploy.rebuildProductionVariables') : t('deploy.publishProductionVariables')}
              </Busy>
            </Button>
          </>
        }
      />
    )
  }
  return (
    <ActionDialog
      title={t('deploy.promoteProduction')}
      working={!!working}
      onClose={onClose}
      description={
        <>
          <p>
            <Trans t={t} i18nKey="deploy.productionSwitch" values={{ name, id: d.id }} components={{ project: <span className="font-medium text-foreground" />, id: <Id children={null} /> }} />
          </p>
          {d.target === 'preview' && <p>{t('deploy.promotePreviewVariables')}</p>}
          {d.staged && <p>{t('deploy.stagedNoRebuild')}</p>}
        </>
      }
      actions={
        <Button disabled={!!working} onClick={() => run('refuse')}>
          <Busy busy={working === 'refuse'} label={t('deploy.promoting')}>
            {t('deploy.promote')}
          </Busy>
        </Button>
      }
    />
  )
}

export function RollbackDialog({ d, onClose }: { d: Deployment; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const done = useDone()
  const name = useProjectName(d.project)
  const [working, setWorking] = useState(false)
  const run = async () => {
    setWorking(true)
    try {
      const r = await rollbackProject({ data: { project: d.project, to: d.id } })
      if (!r.ok) return failed(t('deploy.rollbackFailed'), r.error, i18n.language)
      toast.success(t('deploy.rolledBack', { name, id: d.id }), { description: t('deploy.productionDomainsSwitch') })
      await done(d.project)
      onClose()
    } catch (e) {
      failed(t('deploy.rollbackFailed'), (e as Error).message, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <ActionDialog
      title={t('deploy.rollback')}
      working={working}
      onClose={onClose}
      description={
        <>
          <p>
            <Trans t={t} i18nKey="deploy.rollbackSwitch" values={{ name, id: d.id, when: ago(d.createdAt, Date.now(), i18n.language) }} components={{ project: <span className="font-medium text-foreground" />, id: <Id children={null} /> }} />
          </p>
          <p>{t('deploy.rollbackExplanation')}</p>
        </>
      }
      actions={
        <Button disabled={working} onClick={run}>
          <Busy busy={working} label={t('deploy.rollingBack')}>
            {t('deploy.rollBack')}
          </Busy>
        </Button>
      }
    />
  )
}

export function RedeployDialog({ d, onClose }: { d: Deployment; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const done = useDone()
  const name = useProjectName(d.project)
  const [working, setWorking] = useState(false)
  const [useCache, setUseCache] = useState(true)
  const production = d.target === 'production'
  const target = t(production ? 'deploy.productionInSentence' : 'deploy.previewInSentence')
  const settings = t(onServer ? 'deploy.resourceLimits' : 'deploy.functionSettings')
  const answered = (r: Awaited<ReturnType<typeof redeployDeployment>>) => {
    if (!r.ok) return failed(t('deploy.redeployFailed'), r.error, i18n.language)
    if (r.result.building) {
      toast.success(t('deploy.deploymentBuilding', { name, id: r.result.id }), {
        description: production ? t('deploy.redeployBuildingProduction', { id: d.id }) : t('deploy.redeployBuildingPreview', { id: d.id }),
      })
    } else {
      toast.success(t('deploy.deploymentReady', { name, id: r.result.id }), {
        description: r.result.live ? t('deploy.servingProductionNow') : t('deploy.redeployReady', { target, id: d.id }),
      })
    }
    return r.result.id
  }
  const run = async () => {
    setWorking(true)
    try {
      const asked = redeployDeployment({ data: { id: d.id, production, noCache: d.rebuilds && !useCache } })
      // A build published again: the dialog closes onto the new deployment's page as soon as it's
      // recorded, which shows it publishing; its answer comes as a toast.
      const opened = d.rebuilds ? null : await recordedFirst(d, asked)
      if (opened) {
        onClose()
        void asked.then(answered, (e: Error) => failed(t('deploy.redeployFailed'), e.message, i18n.language)).then(() => done(d.project))
        await done(d.project, opened)
        return
      }
      const id = answered(await asked)
      if (!id) return
      await done(d.project, id)
      onClose()
    } catch (e) {
      failed(t('deploy.redeployFailed'), (e as Error).message, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <ActionDialog
      title={t('deploy.redeploy')}
      working={working}
      onClose={onClose}
      description={
        d.rebuilds ? (
          <>
            <p>
              <Trans t={t} i18nKey="deploy.redeployBuildExplanation" values={{ id: d.id, target, name, settings }} components={{ id: <Id children={null} />, project: <span className="font-medium text-foreground" /> }} />
            </p>
            {production && <p>{t('deploy.redeployProductionReady')}</p>}
            <p>{t('deploy.restoreDeploymentHint')}</p>
            <label className="flex items-center gap-2 pt-1 text-foreground">
              <Checkbox checked={useCache} onCheckedChange={(c) => setUseCache(c === true)} disabled={working} />
              {t('deploy.useExistingBuildCache')}
            </label>
            {!useCache && <p>{t('deploy.refreshBuildCache')}</p>}
          </>
        ) : (
          <>
            <p>
              <Trans t={t} i18nKey="deploy.redeployPublishExplanation" values={{ id: d.id, target, name, settings }} components={{ id: <Id children={null} />, project: <span className="font-medium text-foreground" /> }} />
            </p>
            <p>{t(production ? 'deploy.republishProductionTiming' : 'deploy.republishPreviewTiming')}</p>
            <p>
              <Trans t={t} i18nKey="deploy.redeploySourceUnavailable" values={{ id: d.id }} components={{ id: <Id children={null} />, command: <code className="font-mono text-xs" /> }} />
            </p>
            <p>{t('deploy.restoreDeploymentHint')}</p>
          </>
        )
      }
      actions={
        <Button disabled={working} onClick={run}>
          <Busy busy={working} label={t('deploy.starting')}>
            {t('deploy.redeploy')}
          </Busy>
        </Button>
      }
    />
  )
}

export function CancelDialog({ d, onClose }: { d: Deployment; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const done = useDone()
  const name = useProjectName(d.project)
  const [working, setWorking] = useState(false)
  const run = async () => {
    setWorking(true)
    try {
      const r = await cancelDeployment({ data: { id: d.id } })
      if (!r.ok) return failed(t('deploy.cancelFailed'), r.error, i18n.language)
      toast.success(t('deploy.deploymentCanceled', { name, id: d.id }), { description: t('deploy.builderStopsSoon') })
      await done(d.project)
      onClose()
    } catch (e) {
      failed(t('deploy.cancelFailed'), (e as Error).message, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <ActionDialog
      title={t('deploy.cancelDeployment')}
      working={working}
      onClose={onClose}
      description={
        <>
          <p>
            <Trans t={t} i18nKey="deploy.cancelExplanation" values={{ id: d.id }} components={{ id: <Id children={null} /> }} />
          </p>
        </>
      }
      actions={
        <Button variant="destructive" disabled={working} onClick={run}>
          <Busy busy={working} label={t('deploy.canceling')}>
            {t('deploy.cancelDeployment')}
          </Busy>
        </Button>
      }
    />
  )
}

export function DeleteDialog({ d, onClose }: { d: Deployment; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const name = useProjectName(d.project)
  const navigate = useNavigate()
  const [working, setWorking] = useState(false)
  const run = async () => {
    setWorking(true)
    try {
      const r = await removeDeployment({ data: { id: d.id } })
      if (!r.ok) return failed(t('deploy.deleteFailed'), r.error, i18n.language)
      toast.success(t('deploy.deploymentDeleted', { name, id: d.id }))
      // Its own page has nothing left to show: back to the list.
      if (window.location.pathname.endsWith(`/deployments/${d.id}`)) await navigate({ to: '/projects/$project/deployments', params: { project: d.project } })
      void client.invalidateQueries()
      onClose()
    } catch (e) {
      failed(t('deploy.deleteFailed'), (e as Error).message, i18n.language)
    } finally {
      setWorking(false)
    }
  }
  return (
    <ActionDialog
      title={t('deploy.deleteDeployment')}
      working={working}
      onClose={onClose}
      description={
        <>
          <p>
            <Trans t={t} i18nKey="deploy.deleteExplanation" values={{ url: d.url, id: d.id }} components={{ url: <Id children={null} />, id: <Id children={null} /> }} />
          </p>
          {d.target === 'production' && <p>{t('deploy.deletePreviousProduction')}</p>}
        </>
      }
      actions={
        <Button variant="destructive" disabled={working} onClick={run}>
          <Busy busy={working} label={t('deploy.deleting')}>
            {t('deploy.deleteDeployment')}
          </Busy>
        </Button>
      }
    />
  )
}
