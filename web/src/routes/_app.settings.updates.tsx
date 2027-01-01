import { installCommand, siteOriginFrom } from '#/site/links'
import { useMatches } from '@tanstack/react-router'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Check, Circle, Loader2, Minus, X } from 'lucide-react'
import { toast } from 'sonner'

import { Tag } from '#/components/common'
import { SettingCard } from '#/components/settings'
import { SettingsSkeleton } from '#/components/skeletons'
import { ConfirmDialog, failed } from '#/components/staged'
import { Button } from '#/components/ui/button'
import { askUpgrade, q } from '#/lib/api'
import { ago, dateTime } from '#/lib/format'
import { onServer, say } from '#/lib/place'
import { type UpdateRun, type UpdateStep, type UpdatesView, type UpgradeOp, stopped, underWay } from '#/lib/updates'
import { cn } from '#/lib/utils'

export const Route = createFileRoute('/_app/settings/updates')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.updates())
  },
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Updates – orbit' }] }),
  component: UpdatesPage,
})

/** How long a page waits for the upgrader to pick up what it was asked, before saying it didn't. */
const PICKUP_MS = 90_000

type Asked = { op: UpgradeOp['op']; at: number }

function UpdatesPage() {
  const { t: tr } = useTranslation()
  const client = useQueryClient()
  const [asked, setAsked] = useState<Asked | null>(null)
  const [loadedAt] = useState(() => Date.now())
  const { data } = useSuspenseQuery({
    ...q.updates(),
    // Every few seconds while something runs or was just asked for; otherwise now and then.
    refetchInterval: (query) => {
      const v = query.state.data as UpdatesView | undefined
      return asked || underWay(v?.run, Date.now()) ? 3_000 : 60_000
    },
  })
  const now = data.now
  const run = data.run
  const going = underWay(run, now)

  // What was asked shows as picked up once a run newer than the asking appears (or a check lands).
  useEffect(() => {
    if (!asked) return
    const picked = asked.op === 'check' ? (data.latest?.checkedAt ?? 0) >= asked.at - 5_000 : !!run && Math.max(run.startedAt, run.beatAt) >= asked.at - 5_000
    const refusedNow = asked.op !== 'check' && (data.refused?.at ?? 0) >= asked.at - 5_000
    if (refusedNow) {
      // Its card says why.
      setAsked(null)
    } else if (picked) {
      setAsked(null)
      if (asked.op === 'check') toast.success(data.newer ? tr('settings.orbitIsOut', { v0: data.latest?.version }) : tr('settings.youHaveTheNewestRelease'))
    } else if (Date.now() - asked.at > PICKUP_MS) {
      setAsked(null)
      toast.error(tr('settings.theUpgraderDidnTStart'), { description: tr('settings.tryAgainInAMinuteIf'), duration: 15_000 })
    }
  }, [asked, data, run])

  const ask = async (op: UpgradeOp) => {
    try {
      await askUpgrade(op)
      setAsked({ op: op.op, at: Date.now() })
      await client.invalidateQueries({ queryKey: ['updates'] })
      return true
    } catch (e) {
      failed(op.op === 'check' ? tr('settings.couldnTCheckForANew') : op.op === 'back' ? tr('settings.couldnTGoBack') : tr('settings.couldnTStartTheUpgrade'), e)
      return false
    }
  }

  const waiting = !!asked && asked.op !== 'check'
  const busy = going || waiting
  const finished = run?.state === 'done'
  // A stopped upgrade is tried again or undone (on its card) before anything else. A server undoes
  // one by itself.
  const unfinished = !onServer && stopped(run, now) && run?.op === 'upgrade'
  const runCard = run && <RunCard run={run} now={now} owner={data.owner} loadedAt={loadedAt} onRetry={() => ask({ op: 'continue', run: run.id })} onBack={() => ask({ op: 'back' })} />

  return (
    <div className="flex flex-col gap-6">
      <VersionCard data={data} checking={asked?.op === 'check'} disabled={busy} onCheck={() => void ask({ op: 'check' })} />
      {!data.version ? (
        <FirstUpgradeCard />
      ) : (
        <>
          {waiting && !going && <StartingCard op={asked.op} />}
          {data.refused && !busy && <RefusedCard refused={data.refused} now={now} />}
          {run && !finished && (going || !waiting) && runCard}
          {data.newer && data.latest && <NewReleaseCard data={data} disabled={busy || unfinished} onUpgrade={() => ask({ op: 'start', to: data.latest!.version })} />}
          {/* One that finished is history: below what can be done next. */}
          {run && finished && !waiting && runCard}
          {data.previous && !unfinished && <GoBackCard data={data} disabled={busy} onBack={() => ask({ op: 'back' })} />}
        </>
      )}
    </div>
  )
}

function VersionCard({ data, checking, disabled, onCheck }: { data: UpdatesView; checking: boolean; disabled: boolean; onCheck: () => void }) {
  const { t: tr, i18n } = useTranslation()
  const checked = data.latest?.checkedAt
  const looks = onServer ? tr('settings.itLooksOnceADay') : tr('settings.itLooksOnceADayAnd')
  return (
    <SettingCard
      title={tr('settings.version')}
      description={data.version ? (onServer ? tr('settings.theReleaseOfOrbitThisServer') : tr('settings.theReleaseOfOrbitThisTeam')) : tr('settings.thisInstallIsFromBeforeReleases')}
      hint={data.owner ? `${checked ? tr('settings.lookedForANewRelease', { v0: ago(checked, data.now, i18n.language) }) : tr('settings.itHasnTLookedForA')} ${looks}` : tr('settings.anOwnerOfTheTeamCan287')}
      action={
        data.owner && data.version ? (
          <Button size="sm" variant="outline" disabled={disabled || checking} onClick={onCheck}>
            {checking ? (
              <>
                <Loader2 className="animate-spin" /> {tr('settings.checking')}
              </>
            ) : (
              tr('settings.checkNow')
            )}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-lg font-medium">{data.version ?? tr('settings.orOlder')}</span>
        {data.version && !data.newer && data.latest && <Tag tone="success">{tr('settings.upToDate')}</Tag>}
        {data.newer && <Tag tone="signal">{data.latest?.version} {tr('settings.isOut')}</Tag>}
      </div>
      {data.installedAt && <p className="mt-1.5 text-sm text-muted-foreground">{tr('settings.since')} {dateTime(data.installedAt, i18n.language)}</p>}
    </SettingCard>
  )
}

/** A server's next release: whoever holds the server brings it in there, as root. */
/** An install from before upgrades: its first one is from a terminal, after which they're here. */
function FirstUpgradeCard() {
  const origin = siteOriginFrom(useMatches())
  const { t: tr } = useTranslation()
  return (
    <SettingCard title={tr('settings.upgrade')} description={tr('settings.upgradeOnceFromATerminalWith')}>
      <pre className="overflow-x-auto rounded-lg border bg-muted/40 px-3 py-2.5 font-mono text-xs leading-relaxed">
        {`${installCommand(origin)}\norbit upgrade`}
      </pre>
    </SettingCard>
  )
}

function StartingCard({ op }: { op: UpgradeOp['op'] }) {
  const { t: tr } = useTranslation()
  return (
    <SettingCard title={op === 'back' ? tr('settings.goingBack') : tr('settings.upgrading')} description={tr('settings.starting')}>
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> {tr('settings.waitingForTheUpgraderToBegin')}
      </p>
    </SettingCard>
  )
}

function RefusedCard({ refused, now }: { refused: NonNullable<UpdatesView['refused']>; now: number }) {
  const { t: tr, i18n } = useTranslation()
  const what = refused.op === 'back' ? tr('settings.goingBack') : refused.op === 'continue' ? tr('settings.tryingAgain') : tr('settings.upgradingTo', { v0: refused.to })
  return (
    <SettingCard title={tr('settings.wasRefused', { v0: what })} description={tr('settings.askedNothingWasChanged', { v0: ago(refused.at, now, i18n.language), v1: refused.by ? tr('settings.by', { v0: refused.by }) : '' })}>
      <div className="max-w-2xl rounded-lg border border-error/25 bg-error-soft px-3.5 py-3 text-sm">
        <p className="font-medium text-error">{tr('settings.theUpgraderSaid')}</p>
        <p className="mt-1.5 break-words">{localizeError(refused.why, i18n.language)}</p>
      </div>
    </SettingCard>
  )
}

function NewReleaseCard({ data, disabled, onUpgrade }: { data: UpdatesView; disabled: boolean; onUpgrade: () => Promise<boolean> }) {
  const { t: tr, i18n } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  const latest = data.latest!
  return (
    <SettingCard
      title={`orbit ${latest.version}`}
      description={tr('settings.aNewerReleaseThanTheThis', { v0: data.version, v1: (i18n.language === 'zh-CN' ? say('团队', '服务器') : say('team', 'server')) })}
      hint={say(
        tr('settings.takesAboutMinutesYourAppsKeep'),
        tr('settings.takesAboutAMinuteAndVisitors'),
      )}
      action={
        data.owner ? (
          <Button size="sm" disabled={disabled} onClick={() => setConfirming(true)}>
            {tr('settings.upgradeTo')} {latest.version}
          </Button>
        ) : undefined
      }
    >
      {latest.notes.length > 0 && (
        <ul className="flex max-w-2xl list-disc flex-col gap-1.5 pl-5 text-sm">
          {latest.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {latest.monthlyUsd > 0 && <p className="mt-3 text-sm text-muted-foreground">{tr('settings.runningItCostsAbout')}{latest.monthlyUsd} {tr('settings.aMonthPlusWhatYourApps')}</p>}
      {confirming && (
        <ConfirmDialog
          title={tr('settings.upgradeTo313', { v0: latest.version })}
          description={say(
            tr('settings.theRouterBuildsAlertsAndThis'),
            tr('settings.theRouterBuildsAndThisDashboard'),
          )}
          label={tr('settings.upgrade')}
          busy="Starting…"
          onClose={() => setConfirming(false)}
          onConfirm={onUpgrade}
        >
          <p className="text-sm text-muted-foreground">{tr('settings.afterwardsYouCanGoBackTo')} {data.version} {tr('settings.fromThisPage')}</p>
        </ConfirmDialog>
      )}
    </SettingCard>
  )
}

function GoBackCard({ data, disabled, onBack }: { data: UpdatesView; disabled: boolean; onBack: () => Promise<boolean> }) {
  const { t: tr } = useTranslation()
  const [confirming, setConfirming] = useState(false)
  return (
    <SettingCard
      title={tr('settings.goBackTo', { v0: data.previous })}
      description={tr('settings.runsSRouterBuildsAndDashboard', { v0: data.previous })}
      hint={data.owner ? tr('settings.forWhenSomethingInTheNew') : undefined}
      action={
        data.owner ? (
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => setConfirming(true)}>
            {tr('settings.goBack')}
          </Button>
        ) : undefined
      }
    >
      {confirming && (
        <ConfirmDialog
          title={tr('settings.goBackTo322', { v0: data.previous })}
          description={tr('settings.toSettingsThatOnlyHasAre', { v0: say(tr('settings.theRouterBuildsAlertsAndThis324'), tr('settings.theRouterBuildsAndThisDashboard325')), v1: data.previous, v2: say(tr('settings.oneAtATime'), ''), v3: data.version })}
          label={tr('settings.goBackTo', { v0: data.previous })}
          busy="Starting…"
          onClose={() => setConfirming(false)}
          onConfirm={onBack}
        />
      )}
    </SettingCard>
  )
}

function RunCard({
  run,
  now,
  owner,
  loadedAt,
  onRetry,
  onBack,
}: {
  run: UpdateRun
  now: number
  owner: boolean
  loadedAt: number
  onRetry: () => Promise<boolean>
  onBack: () => Promise<boolean>
}) {
  const { t: tr, i18n } = useTranslation()
  const going = underWay(run, now)
  const halted = stopped(run, now)
  const [retrying, setRetrying] = useState(false)
  const [backing, setBacking] = useState(false)
  // An upgrade that stopped partway can also be undone: everything it replaced goes back to what ran.
  const undo = !onServer && halted && owner && run.op === 'upgrade'
  const title = run.state === 'done' ? (run.op === 'back' ? tr('settings.lastWentBackTo', { v0: run.to }) : tr('settings.lastUpgradeTo', { v0: run.to })) : run.op === 'back' ? tr('settings.goingBackTo', { v0: run.to }) : tr('settings.upgradeTo330', { v0: run.to })
  const who = run.place === 'terminal' ? tr('settings.fromATerminal', { v0: run.by.replace(/^terminal \((.*)\)$/, '$1') }) : tr('settings.by332', { v0: run.by })
  const when = run.finishedAt ? tr('settings.finished', { v0: ago(run.finishedAt, now, i18n.language) }) : tr('settings.started', { v0: ago(run.startedAt, now, i18n.language) })
  // A dashboard replaced while this page was open: the page itself is from before.
  const replaced = run.state === 'done' && (run.finishedAt ?? 0) > loadedAt && run.steps.some((s) => s.id === 'dashboard' && s.state === 'done')
  return (
    <SettingCard
      title={title}
      description={tr('settings.updateSummary', { when, who })}
      hint={
        replaced
          ? tr('settings.thisPageIsFromTheDashboard')
          : halted && owner
            ? run.state === 'failed'
              ? say(tr('settings.fixWhatItSaysThenTry', { v0: run.from }), tr('settings.fixWhatItSaysThenTry337'))
              : say(tr('settings.itStoppedAnsweringPartwayTryAgain'), tr('settings.itStoppedAnsweringPartwayTryAgain339'))
            : going
              ? tr('settings.youCanLeaveThisPageIt')
              : undefined
      }
      action={
        replaced ? (
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            {tr('settings.reload')}
          </Button>
        ) : halted && owner ? (
          <span className="flex items-center gap-2">
            {undo && (
              <Button
                size="sm"
                variant="outline"
                disabled={retrying || backing}
                onClick={async () => {
                  setBacking(true)
                  await onBack()
                  setBacking(false)
                }}
              >
                {backing ? tr('settings.starting') : tr('settings.goBackTo', { v0: run.from })}
              </Button>
            )}
            <Button
              size="sm"
              disabled={retrying || backing}
              onClick={async () => {
                setRetrying(true)
                await onRetry()
                setRetrying(false)
              }}
            >
              {retrying ? tr('settings.starting') : tr('settings.tryAgain')}
            </Button>
          </span>
        ) : undefined
      }
    >
      <div className="flex items-center gap-2">
        {going ? (
          <Tag tone="signal">
            <Loader2 className="animate-spin" /> {tr('settings.running')}
          </Tag>
        ) : run.state === 'done' ? (
          <Tag tone="success">{tr('settings.done')}</Tag>
        ) : (
          <Tag tone="error">{tr('settings.stopped')}</Tag>
        )}
        <span className="font-mono text-xs text-muted-foreground">
          {run.from} → {run.to}
        </span>
      </div>
      <ol className="mt-4 flex max-w-xl flex-col gap-2">
        {run.steps.map((s) => (
          <StepRow key={s.id} step={s} stale={halted && s.state === 'running'} />
        ))}
      </ol>
      {run.problem && (
        <div className="mt-4 max-w-2xl rounded-lg border border-error/25 bg-error-soft px-3.5 py-3 text-sm">
          <p className="font-medium text-error">{tr('settings.stoppedWhile')} {localizeError(run.problem.action, i18n.language)}</p>
          <p className="mt-1.5">{localizeError(run.problem.cause, i18n.language)}</p>
          <p className="mt-1.5 text-muted-foreground">{localizeError(run.problem.fix, i18n.language)}</p>
          {run.problem.said && <p className="mt-2 font-mono text-xs break-words text-muted-foreground">{run.problem.said}</p>}
        </div>
      )}
      {owner && !!run.lines?.length && (
        <details className="mt-4">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">{tr('settings.whatItDid')}</summary>
          <pre className="scroll-thin mt-2 max-h-72 overflow-auto rounded-lg border bg-muted/40 px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap">{run.lines.join('\n')}</pre>
        </details>
      )}
    </SettingCard>
  )
}

function StepRow({ step, stale }: { step: UpdateStep; stale: boolean }) {
  const { t: tr } = useTranslation()
  const icon =
    step.state === 'done' ? (
      <Check className="size-4 text-success" />
    ) : step.state === 'skipped' ? (
      <Minus className="size-4 text-muted-foreground" />
    ) : step.state === 'failed' || stale ? (
      <X className="size-4 text-error" />
    ) : step.state === 'running' ? (
      <Loader2 className="size-4 animate-spin text-signal-ink" />
    ) : (
      <Circle className="size-3.5 text-muted-foreground/60" />
    )
  return (
    <li className="flex items-center gap-2.5 text-sm">
      <span className="flex size-4 items-center justify-center">{icon}</span>
      <span className={cn(step.state === 'waiting' && 'text-muted-foreground')}>{tr('settings.update_' + (step.title === 'Copy the new version into your account' ? 'copy' : step.id), { defaultValue: step.title })}</span>
      {step.state === 'skipped' && <span className="text-xs text-muted-foreground">{tr('settings.nothingToChange')}</span>}
      {step.secs != null && step.state === 'done' && <span className="text-xs text-muted-foreground tabular-nums">{duration(step.secs)}</span>}
    </li>
  )
}

function duration(secs: number) {
  if (secs < 60) return `${secs}s`
  const m = Math.floor(secs / 60)
  return secs % 60 ? `${m}m ${secs % 60}s` : `${m}m`
}
