import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { toast } from 'sonner'

import { Copyable, Soon } from '#/components/common'
import { SaveButton, SettingCard } from '#/components/settings'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { q, renameTeam } from '#/lib/api'
import { dateTime } from '#/lib/format'
import { onServer, say } from '#/lib/place'
import { SettingsSkeleton } from '#/components/skeletons'

export const Route = createFileRoute('/_app/settings/')({
  pendingComponent: () => <SettingsSkeleton />,
  component: General,
})

function General() {
  const { t: tr, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.teamSettings())
  const client = useQueryClient()
  const { team } = data
  const [name, setName] = useState(team.name)
  const [busy, setBusy] = useState(false)
  const clean = name.trim().replace(/\s+/g, ' ')
  const save = async () => {
    setBusy(true)
    try {
      await renameTeam({ data: { name: clean } })
      toast.success(tr('settings.theTeamIsNow', { v0: clean }))
      await Promise.all([client.invalidateQueries({ queryKey: ['team-settings'] }), client.invalidateQueries({ queryKey: ['shell'] })])
    } catch (e) {
      toast.error(tr('settings.nameNotSaved'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={tr('settings.teamName')}
        description={tr('settings.theNameShownInTheSidebar')}
        hint={data.manage ? tr('settings.upToCharacters') : data.stored ? tr('settings.anOwnerOfTheTeamCan') : tr('settings.itCanBeChangedOnceAn') + say(tr('settings.withGithub'), '.')}
        action={data.manage ? <SaveButton dirty={!!clean && clean !== team.name} busy={busy} onClick={save} /> : undefined}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (data.manage && clean && clean !== team.name) void save()
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value.slice(0, 32))} disabled={!data.manage || busy} className="max-w-sm" aria-label={tr('settings.teamName')} />
        </form>
      </SettingCard>
      {/* A server's dashboard is at the server's own address, and has the one team. */}
      {!onServer && <SettingCard
        title={tr('settings.teamUrl')}
        description={tr('settings.yourTeamSAddressOnForkrail')}
        hint={tr('settings.lowercaseLettersDigitsAndDashes')}
        action={<Soon />}
      >
        <InputGroup className="max-w-sm">
          <InputGroupAddon>
            <InputGroupText>forkrail.com/</InputGroupText>
          </InputGroupAddon>
          <InputGroupInput value={team.slug} disabled readOnly aria-label={tr('settings.teamUrl')} />
        </InputGroup>
      </SettingCard>}
      <SettingCard title={tr('settings.teamId')} description={tr('settings.usedByTheCliAndThe')} hint={team.createdAt ? tr('settings.created', { v0: dateTime(team.createdAt, i18n.language) }) : undefined}>
        <div className="inline-flex rounded-lg border bg-muted/40 px-3 py-1.5">
          <Copyable text={`team_${team.slug}`} />
        </div>
      </SettingCard>
      {!onServer && <SettingCard
        danger
        title={tr('settings.deleteTeam')}
        description={tr('settings.removesTheTeamItsProjectsTheir', { v0: data.projects })}
        hint={tr('settings.thisCanTBeUndone')}
        action={
          <span className="flex items-center gap-2">
            <Soon />
            <Button variant="destructive" size="sm" disabled>
              {tr('settings.deleteTeam')}
            </Button>
          </span>
        }
      />}
    </div>
  )
}
