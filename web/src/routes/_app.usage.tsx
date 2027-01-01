import messages from '#/i18n/modules/metrics.json'
import { createFileRoute } from '@tanstack/react-router'

import { ServerUsagePage } from '#/components/this-server'
import { UsagePending } from '#/components/usage-page'
import { q } from '#/lib/api'

export const Route = createFileRoute('/_app/usage')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(q.serverNow())
    void context.queryClient.prefetchQuery(q.serverUsage(7))
  },
  pendingComponent: UsagePending,
  head: ({ matches }) => ({
    meta: [{ title: messages.usagePageTitle[(matches[0]?.loaderData as { locale?: string } | undefined)?.locale === 'zh-CN' ? 1 : 0] }],
  }),
  component: ServerUsagePage,
})
