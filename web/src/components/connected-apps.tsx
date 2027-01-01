import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
/* The chat apps (claude.ai, ChatGPT, …) connected to Forkrail through its MCP server (server/mcp/): the Account page's, and Team settings → Agents & CLI's. */

import { Suspense, useState, type ReactNode } from 'react'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '#/components/ui/button'
import { ago, dateTime } from '#/lib/format'
import { remoteOf } from '#/lib/agents'
import { endMcpGrant, mcpGrants } from '#/lib/mcp-apps'
import { useDashboard } from './agents-ui'

export function ConnectedApps() {
  const { t: tr } = useTranslation()
  const dashboard = useDashboard()
  return (
    <section className="overflow-hidden rounded-2xl bg-card shadow-card">
      <div className="border-b px-5 py-3.5">
        <h2 className="title">{tr('settings.connectedApps')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr('settings.chatAppsSuchAsClaudeAnd')}
        </p>
      </div>
      <ConnectedAppList
        empty={
          <>
            {tr('settings.noneYetInTheAppS')} <code className="font-mono text-[0.92em] text-foreground">{remoteOf(dashboard)}</code> {tr('settings.andApproveItHere')}
          </>
        }
      />
    </section>
  )
}

/** The apps alone, a row each with Disconnect: also Team settings → Agents & CLI's (`agents-page.tsx`). */
export function ConnectedAppList({ empty, className }: { empty: ReactNode; className?: string }) {
  const { t: tr } = useTranslation()
  return (
    <div className={className}>
      <Suspense fallback={<p className="px-5 py-4 text-sm text-muted-foreground">{tr('settings.loading')}</p>}>
        <Apps empty={empty} />
      </Suspense>
    </div>
  )
}

function Apps({ empty }: { empty: ReactNode }) {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const { data } = useSuspenseQuery(mcpGrants())
  const [busy, setBusy] = useState<string | null>(null)

  const disconnect = async (id: string, name: string) => {
    setBusy(id)
    try {
      await endMcpGrant({ data: { id } })
      toast.success(tr('settings.isDisconnected', { v0: name }))
      await client.invalidateQueries({ queryKey: mcpGrants().queryKey })
    } catch (e) {
      toast.error(tr('settings.notDisconnected'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {data.grants.length === 0 && <p className="px-5 py-4 text-sm text-muted-foreground">{empty}</p>}
      {data.grants.map((g) => (
        <div key={g.id} className="flex items-center gap-3 border-b px-5 py-3 last:border-0">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{g.name}</p>
            <p className="truncate text-xs text-muted-foreground" title={tr('settings.connected', { v0: dateTime(g.createdAt, i18n.language) })}>
              {g.from ? `${g.from} · ` : ''}{tr('settings.lastUsed')} {ago(g.lastUsedAt, data.now, i18n.language)} {tr('settings.connected427')} {ago(g.createdAt, data.now, i18n.language)}
            </p>
          </div>
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => disconnect(g.id, g.name)}>
            {busy === g.id && <Loader2 className="animate-spin" />}
            {tr('settings.disconnect')}
          </Button>
        </div>
      ))}
    </>
  )
}
