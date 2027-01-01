import { useTranslation } from 'react-i18next'
import { createFileRoute, useLoaderData } from '@tanstack/react-router'

import { BuildsCard } from '#/components/builds-card'
import { InstallRetentionCard } from '#/components/retention'
import { SettingsSkeleton } from '#/components/skeletons'
import { q } from '#/lib/api'

export const Route = createFileRoute('/_app/settings/deployments')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.installRetention())
    void context.queryClient.prefetchQuery(q.builds())
  },
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Deployments – orbit' }] }),
  component: DeploymentsPage,
})

function DeploymentsPage() {
  const local = useLoaderData({ from: '__root__' })?.localConsole
  const { i18n } = useTranslation()
  return (
    <div className="flex flex-col gap-6">
      {local && <p className="text-sm text-muted-foreground">{i18n.language.startsWith('zh') ? '配置保存在本机。当前未运行 Linux 构建器，不会执行构建。' : 'Settings are saved locally. The Linux builder is offline, so no builds will run.'}</p>}
      <BuildsCard />
      <InstallRetentionCard />
    </div>
  )
}
