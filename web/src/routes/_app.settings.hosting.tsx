import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'

import { Soon } from '#/components/common'
import { HostingChoice } from '#/components/dialogs'
import { SettingCard } from '#/components/settings'
import { Badge } from '#/components/ui/badge'
import { q } from '#/lib/api'
import { onServer } from '#/lib/place'
import { SettingsSkeleton } from '#/components/skeletons'

export const Route = createFileRoute('/_app/settings/hosting')({
  // What only an install on AWS has.
  beforeLoad: () => {
    if (onServer) throw redirect({ to: '/settings' })
  },
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Hosting – forkrail' }] }),
  component: HostingPage,
})

const REGION_NAMES: Record<string, string> = { 'us-east-1': 'settings.washingtonDCUsa', 'us-west-1': 'settings.sanFranciscoUsa' }

function HostingPage() {
  const { t: tr } = useTranslation()
  const { data } = useSuspenseQuery(q.teamSettings())
  const { team } = data
  const [hosting, setHosting] = useState(team.hosting.kind === 'forkrail-cloud' ? team.hosting.kind : ('own-aws' as const))
  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={tr('settings.whereYourAppsRun')}
        description={tr('settings.inYourOwnAwsAccountWhere')}
        hint={tr('settings.connectedWithTheAwsProfileForkrail', { v0: team.hosting.profile })}
        action={<Soon />}
      >
        <HostingChoice value={hosting} onChange={(v) => v === 'own-aws' && setHosting(v)} />
      </SettingCard>
      <SettingCard title={tr('settings.regions')} description={tr('settings.whereYourFunctionsCanRunEach')} hint={tr('settings.moreRegionsAreComing')}>
        <div className="grid max-w-lg gap-2">
          {team.hosting.regions.map((r) => (
            <div key={r} className="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm">
              <span className="font-mono text-xs">{r}</span>
              <span className="text-muted-foreground">{REGION_NAMES[r] ? tr(REGION_NAMES[r]) : r}</span>
              <Badge variant="outline" className="ml-auto font-normal">
                {tr('settings.active')}
              </Badge>
            </div>
          ))}
        </div>
      </SettingCard>
    </div>
  )
}
