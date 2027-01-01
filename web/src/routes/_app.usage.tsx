import messages from '#/i18n/modules/metrics.json'
import { createFileRoute } from '@tanstack/react-router'

import { ServerUsagePage } from '#/components/this-server'
import { UsagePending, UsageRoutePage } from '#/components/usage-page'
import { q } from '#/lib/api'
import { onServer } from '#/lib/place'
import { periodFromSearch, validateUsageSearch } from '#/lib/usage-search'

/*
 * What the period has cost, by what was used and by project. Scope controls
 * (billing period or custom date range, environment, single/multi-project) sit
 * at the top right so they visibly govern the summary figures, chart and
 * breakdown below. Only period changes fetch from the server; environment and
 * project filters run instantaneously on the client against the period's slices.
 * The page is components/usage-page.tsx.
 */
export const Route = createFileRoute('/_app/usage')({
  validateSearch: validateUsageSearch,
  loaderDeps: ({ search }) => periodFromSearch(search),
  loader: async ({ context, deps }) => {
    // On a server of one's own the page is about the server (components/this-server.tsx).
    if ((await context.queryClient.ensureQueryData(q.shell())).server) {
      void context.queryClient.prefetchQuery(q.serverNow())
      void context.queryClient.prefetchQuery(q.serverUsage(7))
      return
    }
    void context.queryClient.prefetchQuery(q.usage(deps))
    void context.queryClient.prefetchQuery(q.spend())
    void context.queryClient.prefetchQuery(q.projectNames())
  },
  pendingComponent: UsagePending,
  head: ({ matches }) => ({
    meta: [{ title: messages.usagePageTitle[(matches[0]?.loaderData as { locale?: string } | undefined)?.locale === 'zh-CN' ? 1 : 0] }],
  }),
  component: UsagePage,
})

function UsagePage() {
  return onServer ? <ServerUsagePage /> : <UsageRoutePage />
}
