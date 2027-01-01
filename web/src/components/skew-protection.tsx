import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { useQuery, useQueryClient } from '#/lib/react-query'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'

import { SaveButton, SettingCard } from '#/components/settings'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Switch } from '#/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '#/components/ui/toggle-group'
import { q, saveSkewProtection } from '#/lib/api'
import type { SkewSettings } from '#/lib/data/types'
import { ago } from '#/lib/format'
import { changesProjects, useRole } from '#/lib/roles'
import { SKEW_DEFAULT_MAX_AGE_S, SKEW_MAX_ALLOWED_DOMAINS, normalizeSkewDomain, validSkewDomain } from '#/lib/skew'
import { say } from '#/lib/place'

/** The maximum ages offered; a project's own other value is offered too. */
const AGES = [3_600, 6 * 3_600, 86_400, 7 * 86_400, 30 * 86_400]
const DEFAULT = 'default'
const NONE = 'none'

/**
 * Skew protection: a page loaded before a deployment keeps asking the
 * deployment it came from for its scripts and data, so a new deployment never
 * breaks it halfway. The routers pin a request that names one of the
 * project's deployments to it, while it's younger than the maximum age. One
 * Save sends what changed through the control function, as the CLI's
 * `forkrail project NAME --skew-protection …` does; it applies at once.
 */
export function SkewProtectionCard({ project, s }: { project: string; s: SkewSettings }) {
  const { t, i18n } = useTranslation()
  const ageWords = (s: number) => {
    const [unit, value] = s % 86_400 === 0 ? ['day', s / 86_400]
      : s % 3_600 === 0 ? ['hour', s / 3_600]
      : s % 60 === 0 ? ['minute', s / 60] : ['second', s]
    return new Intl.NumberFormat(i18n.language, { style: 'unit', unit, unitDisplay: 'long' }).format(value)
  }
  const client = useQueryClient()
  const role = useRole()
  const can = changesProjects(role)
  const { data: list } = useQuery(q.deployments(project))
  // A project that never set it shows what its first deployment will make of it.
  const shownOn = s.set ? s.enabled : s.onForNew
  const savedAge = s.maxAgeDefault ? DEFAULT : String(s.maxAgeS)
  const savedThreshold = s.threshold?.deployment ?? NONE
  const [on, setOn] = useState(shownOn)
  const [age, setAge] = useState(savedAge)
  const [threshold, setThreshold] = useState(savedThreshold)
  const [domains, setDomains] = useState(s.allowedDomains)
  const [typed, setTyped] = useState('')
  const [saving, setSaving] = useState(false)

  const sameDomains = domains.length === s.allowedDomains.length && domains.every((d, i) => d === s.allowedDomains[i])
  const dirty = on !== shownOn || age !== savedAge || threshold !== savedThreshold || !sameDomains
  const candidate = normalizeSkewDomain(typed)
  const typedProblem = typed.trim() && !validSkewDomain(candidate) ? t('project.skewDomainInvalid') : null
  const ages = [...new Set([...AGES, ...(s.maxAgeDefault ? [] : [s.maxAgeS])])].filter((a) => a !== SKEW_DEFAULT_MAX_AGE_S).sort((a, b) => a - b)
  // A threshold is one of the project's deployments; it's only a choice among the ready ones.
  const deployments = (list?.deployments ?? []).filter((d) => d.status === 'ready').slice(0, 25)

  const add = () => {
    if (!candidate || typedProblem || domains.includes(candidate) || domains.length >= SKEW_MAX_ALLOWED_DOMAINS) return
    setDomains([...domains, candidate])
    setTyped('')
  }

  const save = async () => {
    setSaving(true)
    // Only what changed; a new project's first save says on or off too, so it stays as shown.
    const change = {
      ...(on !== s.enabled || !s.set ? { enabled: on } : {}),
      ...(age !== savedAge ? { maxAgeS: age === DEFAULT ? null : Number(age) } : {}),
      ...(threshold !== savedThreshold ? { threshold: threshold === NONE ? null : threshold } : {}),
      ...(!sameDomains ? { allowedDomains: domains } : {}),
    }
    try {
      const r = await saveSkewProtection({ data: { project, ...change } })
      if (!r.ok) {
        toast.error(t('project.skewFailed'), { description: localizeError(r.error, i18n.language), duration: 15_000 })
        return
      }
      void client.invalidateQueries({ queryKey: ['settings', project] })
      toast.success(on ? t('project.skewSaved') : t('project.skewDisabled'), {
        description: on ? t('project.skewOnToast') : t('project.skewOffToast'),
      })
    } catch (e) {
      toast.error(t('project.skewFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  const hint = !can
    ? t('project.membersOnly', { role: role === 'Developer' ? t('project.developer') : t('project.viewer') })
    : !s.set
      ? s.onForNew
        ? t('project.skewNewDefault') + say(' ' + t('project.skewNoCost'), '')
        : t('project.skewUnset') + say(' ' + t('project.skewNoCost'), '')
      : on
        ? t('project.skewAgeHint', { age: ageWords(Number(age === DEFAULT ? SKEW_DEFAULT_MAX_AGE_S : age)) }) + say(' ' + t('project.skewNoCost'), '')
        : t('project.skewOffHint')

  return (
    <SettingCard
      title={t('project.skewTitle')}
      description={t('project.skewDesc')}
      hint={hint}
      action={can ? <SaveButton busy={saving} dirty={dirty && !typedProblem} onClick={() => void save()} /> : undefined}
    >
      <label className="flex items-center gap-2.5 text-sm font-medium">
        <Switch checked={on} onCheckedChange={setOn} disabled={!can} aria-label={t('project.skewTitle')} />
        {on ? t('project.on') : t('project.off')}
        {!s.set && s.onForNew && <span className="text-xs font-normal text-muted-foreground">{t('project.skewNewHint')}</span>}
      </label>

      <div className={on ? 'mt-5 grid gap-5' : 'mt-5 grid gap-5 opacity-60'} aria-disabled={!on}>
        <div>
          <p className="text-sm font-medium">{t('project.skewMaxAge')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('project.skewMaxAgeHint')}</p>
          <ToggleGroup type="single" variant="outline" value={age} onValueChange={(v) => v && setAge(v)} disabled={!can || !on} className="mt-2.5 flex-wrap" spacing={1}>
            <ToggleGroupItem value={DEFAULT} className="h-8 px-2.5 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background">
              {t('project.defaultValue', { value: ageWords(SKEW_DEFAULT_MAX_AGE_S) })}
            </ToggleGroupItem>
            {ages.map((a) => (
              <ToggleGroupItem key={a} value={String(a)} className="h-8 px-2.5 text-xs data-[state=on]:bg-foreground data-[state=on]:text-background">
                {ageWords(a)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        <div>
          <p className="text-sm font-medium">{t('project.skewThreshold')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('project.skewThresholdHint')}</p>
          <Select value={threshold} onValueChange={setThreshold} disabled={!can || !on}>
            <SelectTrigger className="mt-2.5 w-full sm:w-96" aria-label={t('project.skewThreshold')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t('project.none')}</SelectItem>
              {/* A threshold set to a deployment no longer listed stays a choice. */}
              {s.threshold && !deployments.some((d) => d.id === s.threshold?.deployment) && (
                <SelectItem value={s.threshold.deployment}>
                  <span className="font-mono text-xs">{s.threshold.deployment}</span>
                </SelectItem>
              )}
              {deployments.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  <span className="font-mono text-xs">{d.id}</span>
                  <span className="text-muted-foreground">
                    {d.target === 'production' ? t('project.production') : t('project.preview')}, {ago(d.createdAt, Date.now(), i18n.language)}
                    {d.current ? t('project.skewCurrent') : ''}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div>
          <p className="text-sm font-medium">{t('project.skewDomains')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t('project.skewAllowedHint', { max: SKEW_MAX_ALLOWED_DOMAINS })}
          </p>
          {domains.length > 0 && (
            <ul className="mt-2.5 flex flex-wrap gap-1.5">
              {domains.map((d) => (
                <li key={d} className="inline-flex h-7 items-center gap-1 rounded-full border border-input bg-card pr-1 pl-2.5 font-mono text-xs">
                  {d}
                  {can && on && (
                    <button type="button" onClick={() => setDomains(domains.filter((x) => x !== d))} aria-label={t('project.skewRemoveDomain', { domain: d })} className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                      <X className="size-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {can && (
            <form
              className="mt-2.5 flex max-w-md items-start gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                add()
              }}
            >
              <div className="min-w-0 flex-1">
                <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="app.example.com" aria-label={t('project.skewAllowedDomain')} aria-invalid={!!typedProblem} disabled={!on || domains.length >= SKEW_MAX_ALLOWED_DOMAINS} spellCheck={false} autoComplete="off" />
                {typedProblem && <p className="mt-1 text-xs text-error">{typedProblem}</p>}
              </div>
              <Button type="submit" variant="outline" disabled={!on || !candidate || !!typedProblem || domains.includes(candidate) || domains.length >= SKEW_MAX_ALLOWED_DOMAINS}>
                <Plus />
                {t('project.add')}
              </Button>
            </form>
          )}
        </div>
      </div>
    </SettingCard>
  )
}
