/*
 * Settings → Functions → Function regions: where a project's functions run (crates/cli/src/regions.rs).
 * A new project starts in the install's home region (us-east-1, as Vercel's default is iad1); a
 * project with no setting stays where production runs; or any of the regions Vercel runs
 * functions in. A region needs no router: the router nearest the visitor invokes the function in
 * the nearest region the project picked. Production's vercel.json `regions` wins. A region
 * functions haven't run in yet is set up as the setting is saved (its code bucket and env var key);
 * an older control function refused it, and this says how to set it up by hand there.
 */

import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { ChevronRight, Info, Loader2, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'

import { openDeploymentAction, useDeploymentActions } from '#/components/actions'
import { Copyable, Tag } from '#/components/common'
import { SaveButton, SettingCard } from '#/components/settings'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#/components/ui/collapsible'
import { fetchRegionStatus, q, saveFunctionRegions } from '#/lib/api'
import type { RegionSettings } from '#/lib/data/types'
import { FUNCTION_REGIONS, REGION_AREAS, functionRegion, sameRegions, type RegionArea } from '#/lib/regions'
import { changesProjects, useRole } from '#/lib/roles'
import { cn } from '#/lib/utils'


/** Under Settings → Functions; a static site has no Functions section. */
export function FunctionRegionsCard({ project, r }: { project: string; r: RegionSettings }) {
  return <RegionPicker key={r.chosen.join(',')} project={project} r={r} />
}

/** Areas open at first: North America, where the default and the routers are. */
const OPEN_AT_FIRST: RegionArea[] = ['North America']

function RegionPicker({ project, r }: { project: string; r: RegionSettings }) {
  const { t, i18n } = useTranslation()
  const regionName = (name: string) => {
    const region = functionRegion(name)
    return region ? `${t(`project.regionCity_${region.vercel}`)} (${region.vercel})` : name
  }
  const labels = (names: readonly string[]) => new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(names.map(regionName))
  const client = useQueryClient()
  const role = useRole()
  const may = changesProjects(role)
  const actions = useDeploymentActions()
  const { data: list } = useQuery(q.deployments(project))
  const production = list?.deployments.find((d) => d.current)
  const { data: status } = useQuery(q.regionStatus())
  const [checking, setChecking] = useState(false)

  // With no setting of its own a project stays where production runs (the home region for a new
  // one), so production's regions show as picked and saving them again changes nothing.
  const saved = r.chosen.length ? r.chosen : r.production?.length ? r.production : [r.home]
  const [picked, setPicked] = useState<string[]>(saved)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<RegionArea[]>(OPEN_AT_FIRST)
  const ready = (region: string) => !status?.find((s) => s.region === region)?.missing.length
  const unready = picked.filter((x) => !ready(x))
  // Every row says the same: whether this install's control function sets a region up on save.
  const setsUp = !!status?.[0]?.setsUp
  const blocked = unready.length > 0 && !setsUp
  const dirty = picked.length > 0 && !sameRegions(picked, saved)
  // What the next deployment gets: production's vercel.json, else this setting.
  const next = r.pinned ?? saved
  const differs = r.production && !sameRegions(r.production, next)

  const toggle = (region: string, on: boolean) => setPicked((p) => (on ? [...p.filter((x) => x !== region), region] : p.filter((x) => x !== region)))

  const checkAgain = async () => {
    setChecking(true)
    try {
      client.setQueryData(q.regionStatus().queryKey, await fetchRegionStatus({ data: { fresh: true } }))
    } catch (e) {
      toast.error(t('project.regionCheckFailed'), { description: localizeError((e as Error).message, i18n.language) })
    } finally {
      setChecking(false)
    }
  }

  const save = async () => {
    setBusy(true)
    // Always the regions picked: with no setting, a project follows production, not the default.
    const regions = picked
    const settingUp = [...unready]
    try {
      const res = await saveFunctionRegions({ data: { project, regions } })
      if (!res.ok) {
        toast.error(t('project.regionSaveFailed'), { description: localizeError(res.error, i18n.language), duration: 15_000 })
        return
      }
      if (settingUp.length) {
        // They're set up now: the tags and the note go.
        fetchRegionStatus({ data: { fresh: true } })
          .then((fresh) => client.setQueryData(q.regionStatus().queryKey, fresh))
          .catch(() => void client.invalidateQueries({ queryKey: q.regionStatus().queryKey }))
      }
      client.setQueryData(q.settings(project).queryKey, (old) =>
        old?.functions?.regions ? { ...old, functions: { ...old.functions, regions: { ...old.functions.regions, chosen: regions } } } : old,
      )
      void client.invalidateQueries({ queryKey: ['settings', project] })
      toast.success(settingUp.length ? t('project.regionSavedSetup', { regions: labels(settingUp) }) : t('project.regionSaved'), {
        description: r.pinned ? t('project.regionPinnedShort') : t('project.regionNext'),
        action: production ? { label: t('project.redeployProduction'), onClick: () => openDeploymentAction('redeploy', production) } : undefined,
        // With a button it stays long enough to be read and clicked.
        duration: production ? 12_000 : undefined,
      })
    } catch (e) {
      toast.error(t('project.regionSaveFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  const hint = !may
    ? t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })
    : !picked.length
      ? t('project.regionPickOne')
      : blocked
        ? t('project.regionSetUpFirst', { regions: labels(unready) })
        : r.pinned
          ? t('project.regionPinned', { regions: labels(r.pinned) })
          : t('project.regionHint')

  return (
    <>
      <SettingCard
        title={t('project.regionTitle')}
        description={t('project.regionDescription', { home: regionName(r.home) })}
        hint={hint}
        action={may ? <SaveButton busy={busy} dirty={dirty && !blocked} onClick={save} /> : undefined}
      >
        <div className="flex flex-col gap-4">
          {differs && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-signal-line bg-signal-soft px-4 py-3 text-sm">
              <p className="min-w-0 flex-1 basis-64">
                {next.length === 1 ? t('project.regionDiffOne', { production: labels(r.production!), next: labels(next) }) : t('project.regionDiffMany', { production: labels(r.production!), next: labels(next) })}
              </p>
              {production && (
                <Button size="sm" variant="outline" onClick={() => actions.open('redeploy', production)}>
                  <RotateCcw />
                  {t('project.redeployProduction')}
                </Button>
              )}
            </div>
          )}
          <div className="flex flex-col divide-y rounded-xl border">
            {REGION_AREAS.map((area) => {
              const inArea = FUNCTION_REGIONS.filter((x) => x.area === area)
              const here = inArea.filter((x) => picked.includes(x.region))
              return (
                <Collapsible key={area} open={open.includes(area)} onOpenChange={(o) => setOpen((a) => (o ? [...a, area] : a.filter((x) => x !== area)))}>
                  <CollapsibleTrigger className="group flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-sm font-medium hover:bg-muted/50">
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                    <span className="flex-1">{t(`project.regionArea_${area.replaceAll(' ', '')}`)}</span>
                    <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">
                      {here.length ? new Intl.ListFormat(i18n.language, { type: 'unit' }).format(here.map((x) => regionName(x.region))) : inArea.length === 1 ? t('project.regionCountOne', { count: inArea.length }) : t('project.regionCountMany', { count: inArea.length })}
                    </span>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <div className="grid gap-1.5 px-2 pb-2 sm:grid-cols-2 sm:px-3.5 sm:pb-3.5">
                      {inArea.map((x) => {
                        const on = picked.includes(x.region)
                        return (
                          <label
                            key={x.region}
                            className={cn(
                              'flex min-w-0 items-center gap-3 rounded-lg border px-3 py-2 transition-colors',
                              may ? 'cursor-pointer hover:border-foreground/30' : 'opacity-80',
                              on && 'border-foreground/30 bg-muted/60',
                            )}
                          >
                            <Checkbox checked={on} onCheckedChange={(v) => toggle(x.region, v === true)} disabled={!may} aria-label={regionName(x.region)} />
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate text-sm">
                                {t(`project.regionCity_${x.vercel}`)} <span className="text-xs text-muted-foreground">{t(`project.regionCountry_${x.country.replaceAll(' ', '')}`)}</span>
                              </span>
                              <span className="truncate font-mono text-2xs text-muted-foreground">
                                {x.vercel} · {x.region}
                              </span>
                            </span>
                            <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:flex-wrap sm:justify-end">
                              {x.region === r.home && (
                                <Tag className="h-5 px-1.5 text-2xs" title={t('project.regionDefaultHelp')}>
                                  {t('project.default')}
                                </Tag>
                              )}
                              {r.routers.includes(x.region) && (
                                <Tag className="h-5 px-1.5 text-2xs" title={t('project.regionRouterHelp')}>
                                  {t('project.regionRouter')}
                                </Tag>
                              )}
                              {/* Where saving sets a region up, only a picked one says so. */}
                              {!ready(x.region) && (on || !setsUp) && (
                                <Tag
                                  tone={on && !setsUp ? 'warning' : 'plain'}
                                  className="h-5 px-1.5 text-2xs"
                                  title={setsUp ? t('project.regionSetupHelp') : t('project.regionUnreadyHelp')}
                                >
                                  {setsUp ? t('project.regionSetupOnSave') : t('project.regionUnready')}
                                </Tag>
                              )}
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              )
            })}
          </div>

          {unready.length > 0 && setsUp && (
            <div className="flex flex-col gap-1.5 rounded-xl border bg-muted/40 px-4 py-3 text-sm">
              <p>
                {t('project.regionSetupMessage', { regions: labels(unready) })}
              </p>
              {unready.some((x) => functionRegion(x)?.optIn) && (
                <p className="text-xs text-muted-foreground">{t('project.regionOptIn')}</p>
              )}
            </div>
          )}

          {blocked && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm">
              <p>
                {t('project.regionBlocked', { regions: labels(unready) })}
              </p>
              {unready.map((region) => (
                <div key={region} className="flex min-w-0 flex-col gap-1 rounded-lg border bg-card px-3 py-2">
                  <Copyable text={`AWS_REGION=${region} deploy/aws/stack.sh apply secrets`} />
                  <Copyable text={`forkrail regions setup ${region}`} />
                </div>
              ))}
              {unready.some((x) => functionRegion(x)?.optIn) && (
                <p className="text-xs text-muted-foreground">{t('project.regionOptIn')}</p>
              )}
              <div>
                <Button size="sm" variant="outline" onClick={checkAgain} disabled={checking}>
                  {checking && <Loader2 className="animate-spin" />}
                  {t('project.regionCheckAgain')}
                </Button>
              </div>
            </div>
          )}

          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-px size-3.5 shrink-0" />
            <span>
              {t('project.regionRouterNote', { routers: labels(r.routers) })}
            </span>
          </p>
        </div>
      </SettingCard>
      {actions.dialogs}
    </>
  )
}
