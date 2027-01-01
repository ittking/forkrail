import { localizeError } from '#/i18n/errors'
import { Trans, useTranslation } from 'react-i18next'
/*
 * What a project's bulk redirects and routing rules share: every change makes
 * a staged version that serves nothing until it's published. The bar that says
 * so (Publish, Discard), the switch between staging and live, the history of
 * versions (Restore), and the confirmation each of those asks for.
 */

import type { TFunction } from 'i18next'
import { useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CircleDot, GitCommitVertical, History, Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'

import { askRouting } from '#/lib/api'
import type { RedirectsOp, RoutesOp } from '#/server/control'
import { type Published, type RoutingSet, type RoutingVersion, type RoutingVersions, shortId } from '#/lib/routing'
import { ago, dateTime, useNow } from '#/lib/format'
import { cn } from '#/lib/utils'
import { onServer } from '#/lib/place'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { PanelHeader, Panel, Segmented, Tag } from './common'

export function failed(what: string, error: unknown, language = 'en') {
  toast.error(what, { description: localizeError(error instanceof Error ? error.message : String(error), language), duration: 15_000 })
}

/** One thing in a set's count: "1 redirect", "3 rules". */
export function counted(set: RoutingSet, n: number, t: TFunction, language: string) {
  return t(set === 'redirects' ? 'routing.redirectCount' : 'routing.ruleCount', { count: n, number: n.toLocaleString(language) })
}

export function redirectStatusLabel(status: number, t: TFunction) {
  return t(`routing.redirectStatus${status}`, { defaultValue: String(status) })
}

export function versionViewHint(view: View, t: TFunction) {
  return t(view === 'live' ? 'routing.liveViewHint' : 'routing.oldViewHint')
}

/**
 * Ask for a change, then fetch the set again. Resolves to the answer, or
 * null after toasting why it was refused.
 */
export function useRoutingChange(project: string, set: RoutingSet) {
  const { i18n } = useTranslation()
  const client = useQueryClient()
  return async function change<T>(request: RedirectsOp | RoutesOp, failure: string): Promise<T | null> {
    try {
      const result = await askRouting<T>(project, set, request)
      await client.invalidateQueries({ queryKey: ['routing', project, set] })
      return result
    } catch (e) {
      failed(failure, e, i18n.language)
      return null
    }
  }
}

function regionsText(regions: unknown, t: TFunction, language: string) {
  if (Array.isArray(regions) && regions.length) return t('routing.servingIn', { regions: new Intl.ListFormat(language).format(regions.map(String)) })
  if (typeof regions === 'number' && regions > 0) return t('routing.servingCount', { count: regions })
  return t('routing.servingNow')
}

function versionNote(note: string, set: RoutingSet, t: TFunction, language: string) {
  const imported = /^imported (\d+) from (.+?)(, replacing all)?$/s.exec(note)
  if (imported) return t(imported[3] ? 'routing.noteImportReplace' : 'routing.noteImport', { count: imported[1], name: imported[2] })
  const moved = /^moved (.+) to (\d+)$/s.exec(note)
  if (moved) return t('routing.noteMove', { name: moved[1], position: moved[2] })
  const rules = /^set (\d+) rules$/.exec(note)
  if (rules) return t('routing.noteSet', { count: rules[1] })
  const action = /^(added|removed|changed|enabled|disabled) (.+)$/s.exec(note)
  if (!action) return note
  const [, verb, name] = action
  if (set === 'redirects' && /^\d+$/.test(name) && (verb === 'added' || verb === 'removed')) {
    return t(verb === 'added' ? 'routing.noteAddRedirects' : 'routing.noteRemoveRedirects', { redirects: counted(set, Number(name), t, language) })
  }
  const message = { added: 'routing.noteAdd', removed: 'routing.noteRemove', changed: 'routing.noteChange', enabled: 'routing.noteEnable', disabled: 'routing.noteDisable' }
  return t(message[verb as keyof typeof message], { name })
}

/** A yes-or-no before something that changes what's served. */
export function ConfirmDialog({
  title,
  description,
  children,
  label,
  busy,
  destructive,
  disabled,
  onConfirm,
  onClose,
  wide,
}: {
  title: string
  description: ReactNode
  children?: ReactNode
  label: string
  busy: string
  destructive?: boolean
  disabled?: boolean
  onConfirm: () => Promise<boolean | void>
  onClose: () => void
  wide?: boolean
}) {
  const { t } = useTranslation()
  const [working, setWorking] = useState(false)
  return (
    <Dialog open onOpenChange={(open) => !open && !working && onClose()}>
      <DialogContent className={wide ? 'sm:max-w-2xl' : 'sm:max-w-lg'} showCloseButton={!working}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={working}>
            {t('routing.cancel')}
          </Button>
          <Button
            type="button"
            variant={destructive ? 'destructive' : 'default'}
            disabled={disabled || working}
            onClick={async () => {
              setWorking(true)
              try {
                if ((await onConfirm()) !== false) onClose()
              } finally {
                setWorking(false)
              }
            }}
          >
            {working ? (
              <>
                <Loader2 className="animate-spin" /> {busy}
              </>
            ) : (
              label
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Above the list while a staged version waits: what it is, and Publish or Discard. */
export function StagedBar({ project, set, versions, may, why }: { project: string; set: RoutingSet; versions: RoutingVersions; may: boolean; why: string }) {
  const { t, i18n } = useTranslation()
  const now = useNow(versions.now, 30_000)
  const change = useRoutingChange(project, set)
  const [dialog, setDialog] = useState<'publish' | 'discard' | null>(null)
  const staged = versions.versions.find((v) => v.id === versions.staging)
  const live = versions.versions.find((v) => v.id === versions.live)
  if (!versions.staging) return null
  const note = staged?.note ? versionNote(staged.note, set, t, i18n.language) : t('routing.staged')
  const counts = (
    <span className="tnum">
      {t('routing.changeCounts', { live: live ? counted(set, live.count, t, i18n.language) : t('routing.nothing'), staged: staged ? counted(set, staged.count, t, i18n.language) : t('routing.staging') })}
    </span>
  )
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border border-signal-line bg-signal-soft px-5 py-3.5">
      <div className="flex min-w-0 items-start gap-3">
        <CircleDot className="mt-0.5 size-4 shrink-0 text-signal-ink" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">{t('routing.unpublished')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {staged?.created_by ? t('routing.byActor', { action: note, actor: staged.created_by }) : note}
            {staged?.created && <> · {ago(Date.parse(staged.created), now, i18n.language)}</>}
            {' · '}{counts}{' · '}{t('routing.unpublishedHint')}
          </p>
        </div>
      </div>
      {may ? (
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" onClick={() => setDialog('discard')}>
            {t('routing.discard')}
          </Button>
          <Button size="sm" onClick={() => setDialog('publish')}>
            <Upload />
            {t('routing.publish')}
          </Button>
        </div>
      ) : (
        <p className="max-w-sm text-xs text-muted-foreground">{why}</p>
      )}
      {dialog === 'publish' && (
        <ConfirmDialog
          title={t('routing.publishTitle')}
          description={
            <Trans i18nKey={onServer ? 'routing.publishHint' : 'routing.publishHintRegions'} components={{ id: <span className="font-mono">{shortId(versions.staging)}</span>, counts }} />
          }
          label={t('routing.publish')}
          busy={t('routing.publishing')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const r = await change<Published>({ op: 'publish' }, t('routing.publishFailed'))
            if (!r) return false
            toast.success(t('routing.published', { items: counted(set, r.count, t, i18n.language) }), { description: regionsText(r.regions, t, i18n.language) })
          }}
        />
      )}
      {dialog === 'discard' && (
        <ConfirmDialog
          title={t('routing.discardTitle')}
          description={t('routing.discardHint')}
          label={t('routing.discard')}
          busy={t('routing.discarding')}
          destructive
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const r = await change({ op: 'discard' }, t('routing.discardFailed'))
            if (!r) return false
            toast.success(t('routing.discarded'))
          }}
        />
      )}
    </div>
  )
}

/** Which version the list shows: `null` is the one changes are made to (staging, else live). */
export type View = null | 'staging' | 'live' | string

export function viewParam(view: View) {
  return view ?? undefined
}

/** Staging or Live, once there's a staged version; an older one when History opened it. */
export function VersionSwitch({ set, versions, view, onView }: { set: RoutingSet; versions: RoutingVersions; view: View; onView: (v: View) => void }) {
  const { t } = useTranslation()
  const count = (id: string | null) => versions.versions.find((v) => v.id === id)?.count
  if (view && view !== 'staging' && view !== 'live') {
    return (
      <div className="flex items-center gap-2">
        <Tag>
          <History />
          <Trans i18nKey="routing.versionBadge" components={{ id: <span className="font-mono">{shortId(view)}</span> }} />
        </Tag>
        <Button variant="ghost" size="sm" onClick={() => onView(null)}>
          {t('routing.backCurrent')}
        </Button>
      </div>
    )
  }
  if (!versions.staging) return null
  const on = view === 'live' ? 'live' : 'staging'
  return (
    <Segmented
      label={t(set === 'redirects' ? 'routing.whichRedirects' : 'routing.whichRules')}
      value={on}
      onChange={(v) => onView(v === 'staging' ? null : v)}
      options={[
        { value: 'staging', label: t('routing.staging'), count: count(versions.staging) },
        { value: 'live', label: t('routing.live'), count: count(versions.live) ?? 0 },
      ]}
    />
  )
}

/** Every version, newest first: view one, or restore it (publish it again). */
export function HistoryPanel({
  project,
  set,
  versions,
  may,
  view,
  onView,
}: {
  project: string
  set: RoutingSet
  versions: RoutingVersions
  may: boolean
  view: View
  onView: (v: View) => void
}) {
  const { t, i18n } = useTranslation()
  const now = useNow(versions.now, 30_000)
  const change = useRoutingChange(project, set)
  const [restoring, setRestoring] = useState<RoutingVersion | null>(null)
  const [all, setAll] = useState(false)
  const list = all ? versions.versions : versions.versions.slice(0, 8)
  return (
    <Panel className="overflow-hidden">
      <PanelHeader title={t('routing.history')} description={t('routing.historyHint')} />
      {versions.versions.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-muted-foreground">{t('routing.noVersions')}</p>
      ) : (
        <ol>
          {list.map((v) => {
            const shown = view === v.id || (view === 'live' && v.live) || ((view === null || view === 'staging') && (versions.staging ? v.staging : v.live))
            const note = v.note ? versionNote(v.note, set, t, i18n.language) : t('routing.changed')
            return (
              <li key={v.id} className={cn('grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 border-b px-5 py-3 last:border-0', shown && 'bg-muted/50')}>
                <GitCommitVertical className={cn('size-4', v.live ? 'text-signal-ink' : 'text-subtle')} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <button type="button" onClick={() => onView(v.live ? 'live' : v.staging ? null : v.id)} className="font-mono text-xs font-semibold underline-offset-4 hover:underline" title={t('routing.showVersion')}>
                      {shortId(v.id)}
                    </button>
                    {v.live && <Tag tone="signal">{t('routing.live')}</Tag>}
                    {v.staging && <Tag tone="warning">{t('routing.staging')}</Tag>}
                    <span className="tnum text-xs text-muted-foreground">{counted(set, v.count, t, i18n.language)}</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground" title={v.created ? dateTime(Date.parse(v.created), i18n.language) : undefined}>
                    {v.created_by ? t('routing.byActor', { action: note, actor: v.created_by }) : note}
                    {v.created && <> · {ago(Date.parse(v.created), now, i18n.language)}</>}
                    {v.published && !v.live && <> · {t('routing.publishedAgo', { time: ago(Date.parse(v.published), now, i18n.language) })}</>}
                  </p>
                </div>
                {may && !v.live ? (
                  <Button variant="outline" size="xs" onClick={() => setRestoring(v)}>
                    {v.staging ? t('routing.publish') : t('routing.restore')}
                  </Button>
                ) : (
                  <span />
                )}
              </li>
            )
          })}
        </ol>
      )}
      {versions.versions.length > 8 && (
        <div className="border-t px-5 py-2.5 text-center">
          <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
            {all ? t('routing.showFewer') : t('routing.showAll', { count: versions.versions.length })}
          </Button>
        </div>
      )}
      {restoring && (
        <ConfirmDialog
          title={restoring.staging ? t('routing.publishTitle') : t('routing.restoreVersion', { version: shortId(restoring.id) })}
          description={
            <>
              {t(restoring.staging
                ? (onServer ? 'routing.restoreStaged' : 'routing.restoreStagedRegions')
                : (onServer ? 'routing.restorePrevious' : 'routing.restorePreviousRegions'), { items: counted(set, restoring.count, t, i18n.language) })}
              {!restoring.staging && versions.staging && <> {t('routing.keepStaging')}</>}
            </>
          }
          label={restoring.staging ? t('routing.publish') : t('routing.restore')}
          busy={restoring.staging ? t('routing.publishing') : t('routing.restoring')}
          onClose={() => setRestoring(null)}
          onConfirm={async () => {
            const r = await change<Published>({ op: 'restore', version: restoring.id }, t(restoring.staging ? 'routing.versionPublishFailed' : 'routing.versionRestoreFailed', { version: shortId(restoring.id) }))
            if (!r) return false
            toast.success(t(restoring.staging ? 'routing.published' : 'routing.restored', { items: counted(set, r.count, t, i18n.language) }), { description: regionsText(r.regions, t, i18n.language) })
          }}
        />
      )}
    </Panel>
  )
}

/** The box a URL is tested in, its answer under it. */
export function TestBox({ title, description, children, result, className }: { title: string; description: string; children: ReactNode; result?: ReactNode; className?: string }) {
  return (
    <Panel className={cn('overflow-hidden', className)}>
      <PanelHeader title={title} description={description} />
      <div className="px-5 py-4">{children}</div>
      {result && <div className="border-t bg-muted/40 px-5 py-4">{result}</div>}
    </Panel>
  )
}
