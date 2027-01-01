import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
/*
 * Team settings → Agents & CLI: everything a person needs to deploy from outside the dashboard, in
 * one place. The CLI (install, sign in to this dashboard, and the terminals signed in as them),
 * the coding agents that run its MCP server (`lib/agents.ts`: pick one, copy its setup), and the
 * chat apps that sign in to the dashboard's own MCP server (`server/mcp/`). The top bar's Agents
 * button (`agents-button.tsx`) opens it. The Account page lists the terminals and apps too.
 */

import { Suspense, useState, type ReactNode } from 'react'
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
import { Bot, ChevronDown, ExternalLink, Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '#/components/ui/button'
import { q, revokeTerminal } from '#/lib/api'
import { ago, dateTime } from '#/lib/format'
import { ANY_OTHER, CHAT_APPS, SHOWN, agentsFor, loginLine, remoteOf } from '#/lib/agents'
import { cn } from '#/lib/utils'

import { AgentLogo, CopyChip, INSTALL, Line, StepText, useDashboard, useOs } from './agents-ui'
import { ConnectedAppList } from './connected-apps'

const CARD = 'overflow-hidden rounded-2xl bg-card shadow-card'

export function AgentsSettings() {
  return (
    <div className="flex flex-col gap-6">
      <CliCard />
      <AgentsCard />
      <ChatAppsCard />
    </div>
  )
}

/** A card's heading: its title and one line, with a link to the docs on the right. */
function Head({ title, children, docs }: { title: string; children: ReactNode; docs: string }) {
  const { t: tr } = useTranslation()
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-4">
      <div className="min-w-0">
        <h2 className="title">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      </div>
      <Button asChild variant="ghost" size="sm" className="-mr-2 shrink-0 text-muted-foreground">
        <a href={docs} target="_blank" rel="noreferrer">
          {tr('settings.docs')}
          <ExternalLink />
        </a>
      </Button>
    </div>
  )
}

/** Above a card's list: what the rows are. */
function ListHead({ children }: { children: ReactNode }) {
  return <p className="border-t bg-muted/40 px-5 py-2 text-xs font-medium text-muted-foreground">{children}</p>
}

/* ── the CLI ─────────────────────────────────────────────────── */

function CliCard() {
  const { t: tr } = useTranslation()
  const dashboard = useDashboard()
  const [os, setOs] = useOs()
  const other = os === 'windows' ? 'unix' : 'windows'
  return (
    <section className={CARD}>
      <Head title="Forkrail CLI" docs="https://forkrail.com/docs/open-source/cli">
        {tr('settings.deployAnyFolderFromYourTerminal')}
      </Head>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 px-5 pt-3 pb-4">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium">{tr('settings.installCli')}</span>
          <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setOs(other)}>
            {tr('settings.switchPlatform', { os: other === 'windows' ? 'Windows' : tr('settings.macosOrLinux') })}
          </button>
        </div>
        <Line text={INSTALL[os].line} />
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {tr('settings.thenInYourAppSFolder')}
          <CopyChip text={loginLine(dashboard)} />
          <CopyChip text="forkrail --prod" />
        </p>
      </div>
      <ListHead>{tr('settings.signedInTerminals')}</ListHead>
      <Suspense fallback={<p className="px-5 py-3 text-sm text-muted-foreground">{tr('settings.loading')}</p>}>
        <Terminals />
      </Suspense>
    </section>
  )
}

/** The machines signed in as this person, newest use first: each deploys as them, until it's signed out. */
function Terminals() {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const dashboard = useDashboard()
  const { data } = useSuspenseQuery(q.account())
  const [busy, setBusy] = useState<string | null>(null)

  const signOut = async (id: string, name: string) => {
    setBusy(id)
    try {
      await revokeTerminal({ data: { id } })
      toast.success(tr('settings.isSignedOut', { v0: name }))
      await client.invalidateQueries({ queryKey: ['account'] })
    } catch (e) {
      toast.error(tr('settings.notSignedOut'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(null)
    }
  }

  const { terminals } = data
  if (!terminals.length) {
    return (
      <p className="px-5 py-3 text-sm text-muted-foreground">
        {tr('settings.noneYetRun')} <code className="font-mono text-[0.92em] text-foreground">{loginLine(dashboard)}</code> {tr('settings.andApproveItHere')}
      </p>
    )
  }
  return (
    <div>
      {terminals.map((t) => (
        <div key={t.id} className="flex items-center gap-3 border-t px-5 py-2.5 first:border-t-0">
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-sm font-medium">{t.name}</p>
            <p className="truncate text-xs text-muted-foreground" title={tr('settings.signedIn', { v0: dateTime(t.createdAt, i18n.language), v1: t.ip ? tr('settings.fromIp', { ip: t.ip }) : '' })}>
              {t.lastUsedAt ? tr('settings.lastUsed443', { v0: ago(t.lastUsedAt, data.now, i18n.language) }) : tr('settings.notUsedYet')} {tr('settings.signedIn445')} {ago(t.createdAt, data.now, i18n.language)}
            </p>
          </div>
          <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => signOut(t.id, t.name)}>
            {busy === t.id && <Loader2 className="animate-spin" />}
            {tr('settings.signOut')}
          </Button>
        </div>
      ))}
    </div>
  )
}

/* ── coding agents ───────────────────────────────────────────── */

const OTHER = 'other'

function AgentsCard() {
  const { t: tr } = useTranslation()
  const dashboard = useDashboard()
  const [chosen, setChosen] = useState(SHOWN[0])
  const [more, setMore] = useState(false)
  // The chat apps have a card of their own below; every other agent is a choice here.
  const coding = agentsFor(dashboard).filter((a) => a.id !== CHAT_APPS)
  const first = coding.filter((a) => SHOWN.includes(a.id))
  const agent = coding.find((a) => a.id === chosen)
  const shown = more ? coding : first
  return (
    <section className={CARD}>
      <Head title={tr('settings.codingAgents')} docs="https://forkrail.com/docs/open-source/agents">
        {tr('settings.addForkrailToYourAgentIt')}
      </Head>
      <div className="flex flex-wrap gap-1.5 px-5 pt-3">
        {shown.map((a) => (
          <Choice key={a.id} on={chosen === a.id} onClick={() => setChosen(a.id)}>
            <AgentLogo agent={a} className="size-4 shrink-0" />
            {a.name}
          </Choice>
        ))}
        {more ? (
          <Choice on={chosen === OTHER} onClick={() => setChosen(OTHER)}>
            <Bot className="size-4 shrink-0" />
            {tr('settings.anotherAgent')}
          </Choice>
        ) : (
          <button
            type="button"
            onClick={() => setMore(true)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {coding.length - first.length} {tr('settings.more')}
            <ChevronDown className="size-3.5" />
          </button>
        )}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 px-5 pt-4 pb-4">
        {agent?.open && (
          <Button asChild size="sm" variant="outline" className="justify-self-start">
            <a href={agent.open}>
              <AgentLogo agent={agent} className="size-4" />
              {tr('settings.addTo')} {agent.name}
            </a>
          </Button>
        )}
        {(agent ? agent.steps : [ANY_OTHER]).map((step, i) => (
          <StepText key={`${chosen}-${i}`} step={step} />
        ))}
      </div>
      <p className="border-t bg-muted/40 px-5 py-3 text-xs text-muted-foreground">
        {tr('settings.agentsSignInThroughTheCli')}
      </p>
    </section>
  )
}

function Choice({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-sm transition-colors hover:border-foreground/30',
        on ? 'border-foreground/40 bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

/* ── chat apps ───────────────────────────────────────────────── */

function ChatAppsCard() {
  const { t: tr } = useTranslation()
  const dashboard = useDashboard()
  return (
    <section className={CARD}>
      <Head title={tr('settings.claudeAndChatgpt')} docs="https://forkrail.com/docs/open-source/agents#chat-apps">
        {tr('settings.addForkrailAsACustomConnector')}
      </Head>
      <div className="px-5 pt-3 pb-4">
        <Line text={remoteOf(dashboard)} />
      </div>
      <ListHead>{tr('settings.connectedApps')}</ListHead>
      <ConnectedAppList className="[&>div]:py-2.5" empty={tr('settings.noneYet455')} />
    </section>
  )
}
