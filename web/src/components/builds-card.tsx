/*
 * Team settings → Deployments, on a server of one's own: how many builds it makes at once
 * (crates/server/src/turns.rs in forkrail/forkrail).
 */

import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { toast } from 'sonner'

import { q, saveBuildsAtOnce } from '#/lib/api'
import { buildChoices } from '#/lib/busy'
import { useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { useRole } from '#/lib/roles'
import { SaveButton, SettingCard } from './settings'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'

const AUTO = 'auto'

export function BuildsCard() {
  const { t, i18n } = useTranslation()
  const owner = useRole() === 'Owner'
  const client = useQueryClient()
  const { data } = useSuspenseQuery(q.builds())
  const was = data.atOnce === null ? AUTO : String(data.atOnce)
  const [chosen, setChosen] = useState(was)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    setSaving(true)
    try {
      client.setQueryData(q.builds().queryKey, await saveBuildsAtOnce({ data: { atOnce: chosen === AUTO ? null : Number(chosen) } }))
      toast.success(t('deploy.buildsSaved'), { description: t('deploy.nextBuildApplies') })
    } catch (e) {
      toast.error(t('deploy.buildsSaveFailed'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setSaving(false)
    }
  }

  const now = [data.running ? t('deploy.buildRunning', { count: data.running }) : null, data.waiting ? t('deploy.buildWaiting', { count: data.waiting }) : null].filter((item): item is string => !!item)
  return (
    <SettingCard
      title={t('deploy.buildsAtOnce')}
      description={t('deploy.buildsAtOnceDescription', { processors: t('deploy.processorCount', { count: data.processors }), memory: data.memoryGb, suggestion: t('deploy.buildRecommended', { count: data.most }) })}
      hint={owner ? (now.length ? t('deploy.buildsNow', { status: new Intl.ListFormat(i18n.language, { type: "unit" }).format(now) }) : t('deploy.nextBuildApplies')) : t('deploy.buildsOwner')}
      action={<SaveButton busy={saving} dirty={owner && chosen !== was} onClick={() => void save()} />}
    >
      <div className="flex flex-col items-start gap-2">
        <Select value={chosen} onValueChange={setChosen} disabled={!owner}>
          <SelectTrigger className="w-full max-w-64" aria-label={t('deploy.buildsAtOnce')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={AUTO}>{t('deploy.buildsServerSize', { count: data.most })}</SelectItem>
            {buildChoices(data).map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n === 1 ? t('deploy.oneAtATime') : t('deploy.upToCount', { count: n })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{t('deploy.buildsCapacityHint')}</p>
      </div>
    </SettingCard>
  )
}
