/*
 * Settings → Functions → Keep warm: how many environments the routers keep
 * ready per region for the project's production deployment
 * (`projects.<name>.keep_warm` in the routing table, crates/router/src/keepwarm.rs),
 * what that costs a month, and what the keeper is doing now. It applies within
 * seconds, without a redeploy.
 */

import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { Info } from 'lucide-react'
import { toast } from 'sonner'

import { q, saveKeepWarm } from '#/lib/api'
import type { FunctionSettings } from '#/lib/data/types'
import { KEEP_WARM, keepWarmView, type KeepWarmRegion, type KeepWarmSetting } from '#/lib/next'
import { keepWarmMonthly, smallUsd } from '#/lib/keep-warm'
import { ago, dateTime, useNow } from '#/lib/format'
import { changesProjects, useRole } from '#/lib/roles'
import { Switch } from '#/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group'
import { SaveButton, SettingCard } from './settings'
import { Dot } from './status'

const duration = (language: string, unit: string, value: number) =>
  new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(value)

function cadence(language: string, seconds: number) {
  if (seconds >= 86_400 && seconds % 86_400 === 0) return duration(language, 'day', seconds / 86_400)
  if (seconds >= 3_600 && seconds % 3_600 === 0) return duration(language, 'hour', seconds / 3_600)
  if (seconds >= 60 && seconds % 60 === 0) return duration(language, 'minute', seconds / 60)
  return duration(language, 'second', seconds)
}

function idleTime(language: string, ms: number) {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return duration(language, 'minute', Math.max(1, minutes))
  const hours = Math.round(minutes / 60)
  return hours < 48 ? duration(language, 'hour', hours) : duration(language, 'day', Math.round(hours / 24))
}

const COUNTS = [1, 2, 3, 5, 10]

export function KeepWarmCard({ project, f, regions, memoryMb }: { project: string; f: FunctionSettings; regions: string[]; memoryMb: number }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const role = useRole()
  const may = changesProjects(role)
  const saved = f.keepWarm
  const savedChoice = saved.environments ?? saved.default
  const [on, setOn] = useState(saved.on)
  // How many while on, or automatic; turning it off keeps the choice for turning it on again.
  const [choice, setChoice] = useState<KeepWarmSetting>(savedChoice === 'auto' ? 'auto' : Math.max(1, savedChoice))
  const [busy, setBusy] = useState(false)
  // Off is 0. Compared as values, so a project that follows the default (null) and the same
  // value chosen again aren't a change; saving the default's value goes back to following it.
  const value: KeepWarmSetting = !on ? 0 : choice
  const wanted: KeepWarmSetting | null = value === saved.default ? null : value
  const setting = savedChoice === 'auto'
    ? t('project.warmSettingAuto')
    : savedChoice === 0 ? t('project.off')
      : savedChoice === 1 ? t('project.warmSettingOne', { count: savedChoice })
      : t('project.warmSettingMany', { count: savedChoice })
  const dirty = value !== savedChoice
  const auto = on && choice === 'auto'
  // Automatic keeps at least one per region: its cost starts at one's, and rises with the busiest moment.
  const n = !on ? 0 : choice === 'auto' ? 1 : choice
  const monthly = n * regions.length * keepWarmMonthly(memoryMb)
  const spread = t('project.warmSpread', { environments: n, regions: regions.length === 1 ? t('project.regionCountOne', { count: regions.length }) : t('project.regionCountMany', { count: regions.length }), memory: memoryMb, interval: cadence(i18n.language, KEEP_WARM.EVERY_S) })

  const save = async () => {
    setBusy(true)
    try {
      const r = await saveKeepWarm({ data: { project, environments: wanted } })
      if (!r.ok) {
        toast.error(t('project.warmFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      client.setQueryData(q.settings(project).queryKey, (old) =>
        old?.functions ? { ...old, functions: { ...old.functions, keepWarm: keepWarmView(wanted, saved.default) } } : old,
      )
      void client.invalidateQueries({ queryKey: ['settings', project] })
      void client.invalidateQueries({ queryKey: ['keep-warm', project] })
      toast.success(t('project.warmSaved'), { description: t('project.warmImmediate') })
    } catch (e) {
      toast.error(t('project.warmFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title={t('project.warmTitle')}
      description={t('project.warmDesc')}
      hint={
        may
          ? auto
            ? t('project.warmAutoCost', { cost: smallUsd(monthly), spread: spread })
            : on
              ? t('project.warmCost', { cost: smallUsd(monthly), spread: spread })
              : t('project.warmOffHint')
          : t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })
      }
      action={may ? <SaveButton busy={busy} dirty={dirty} onClick={save} /> : undefined}
    >
      <div className="flex flex-col gap-4">
        <label className="flex items-center gap-2.5 text-sm font-medium">
          <Switch checked={on} onCheckedChange={setOn} disabled={!may} aria-label={t('project.warmTitle')} />
          {on ? t('project.on') : t('project.off')}
        </label>
        {on && (
          <div className="flex flex-col gap-2">
            <p className="text-xs font-medium text-muted-foreground">{t('project.warmPerRegion')}</p>
            <ToggleGroup type="single" variant="outline" value={String(choice)} onValueChange={(v) => v && setChoice(v === 'auto' ? 'auto' : Number(v))} className="flex-wrap" spacing={1} disabled={!may}>
              {[...new Set([...COUNTS, ...(choice === 'auto' ? [] : [choice])])]
                .sort((a, b) => a - b)
                .map((c) => (
                  <ToggleGroupItem key={c} value={String(c)} className="tnum h-8 px-2.5 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background">
                    {c === saved.default ? t('project.warmCountDefault', { count: c }) : c}
                  </ToggleGroupItem>
                ))}
              <ToggleGroupItem value="auto" className="h-8 px-2.5 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background" title={t('project.warmAutoTitle')}>
                {t('common.auto')}
              </ToggleGroupItem>
            </ToggleGroup>
            <p className="text-xs text-muted-foreground">
              {auto
                ? t('project.warmAutoDetail', { max: KEEP_WARM.MAX })
                : t('project.warmOneHint')}{' '}
              {t('project.warmPauseHint', { duration: cadence(i18n.language, KEEP_WARM.UNUSED_AFTER_S) })}
            </p>
          </div>
        )}
        <KeepWarmNow project={project} off={savedChoice === 0} setting={saved.environments === null ? t('project.warmDefaultSetting', { setting }) : setting} />
      </div>
    </SettingCard>
  )
}

const STATE: Record<KeepWarmRegion['state'], { label: string; tone: string }> = {
  kept: { label: 'project.warmKept', tone: 'text-success' },
  busy: { label: 'project.warmBusy', tone: 'text-success' },
  paused: { label: 'project.warmPaused', tone: 'text-neutral' },
}

/** What the routers' keeper is doing for production now, region by region. */
function KeepWarmNow({ project, setting, off }: { project: string; setting: string; off: boolean }) {
  const { t, i18n } = useTranslation()
  const { data } = useQuery(q.keepWarmState(project))
  const now = useNow(data?.now ?? Date.now(), 5_000)
  const state = data?.state
  return (
    <div className="rounded-xl border">
      <p className="flex flex-col gap-0.5 border-b px-3.5 py-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <span className="font-medium">{t('project.warmNow')}</span>
        <span className="sm:text-right">{setting}</span>
      </p>
      {!data ? (
        <p className="px-3.5 py-3 text-xs text-muted-foreground">{t('project.warmLoading')}</p>
      ) : !state ? (
        <p className="flex items-start gap-2 px-3.5 py-3 text-xs text-muted-foreground">
          <Info className="mt-px size-3.5 shrink-0" />
          {off ? t('project.warmOffState') : t('project.warmWaiting')}
        </p>
      ) : (
        <ul>
          {state.regions.map((r) => (
            <li key={r.region} className="flex flex-col gap-0.5 border-b px-3.5 py-2.5 last:border-b-0 sm:flex-row sm:items-center sm:gap-4">
              <span className="flex shrink-0 items-center gap-2 text-sm whitespace-nowrap sm:w-56">
                <Dot className={STATE[r.state].tone} />
                <span className="font-medium">{t(STATE[r.state].label)}</span>
                <span className="font-mono text-xs text-muted-foreground">{r.region}</span>
              </span>
              <span className="min-w-0 text-xs text-muted-foreground">
                {r.state === 'paused' ? (
                  <>
                    {t('project.warmPausedDesc', { idle: r.lastRequest ? idleTime(i18n.language, now - r.lastRequest) : t('project.warmLongTime') })}
                  </>
                ) : r.state === 'busy' ? (
                  <>
                    {t('project.warmBusyDesc', { when: r.lastRequest ? ago(r.lastRequest, now, i18n.language) : '—' })}
                  </>
                ) : (
                  <>
                    <span title={[r.since, r.lastKeepAlive].filter(Boolean).map((ts) => dateTime(ts!, i18n.language)).join(' · ')}>{t('project.warmKeptDesc', { count: r.environments, since: r.since ? ago(r.since, now, i18n.language) : '—', last: r.lastKeepAlive ? ago(r.lastKeepAlive, now, i18n.language) : '—' })}</span>
                    {r.restarted > 0 ? t('project.warmRestarted', { count: r.restarted }) : ''}
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
