import { copyText } from '#/lib/clipboard'
import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { ChevronDown, Ellipsis, Loader2, Plus, Search, Send, Webhook as WebhookIcon } from 'lucide-react'
import { toast } from 'sonner'

import { Tag } from '#/components/common'
import { useProjectTitles } from '#/components/project-name'
import { CopyLink } from '#/components/protection'
import { SettingCard } from '#/components/settings'
import { SettingsSkeleton } from '#/components/skeletons'
import { ConfirmDialog } from '#/components/staged'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#/components/ui/dropdown-menu'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { RadioGroup, RadioGroupItem } from '#/components/ui/radio-group'
import { Skeleton } from '#/components/ui/skeleton'
import { createWebhook, deleteWebhook, q, testWebhook, updateWebhook } from '#/lib/api'
import { ago, dateTime, ms, useNow } from '#/lib/format'
import { MAX_WEBHOOKS, VERIFY_SNIPPET, WEBHOOK_GROUPS, type Webhook, type WebhookDelivery, eventLabel, eventsAt, webhookUrlProblem } from '#/lib/notify'
import { cn } from '#/lib/utils'
import { onServer, say } from '#/lib/place'

/** Team Settings → Webhooks: signed POSTs to the team's own endpoints when things happen. An owner's. */
export const Route = createFileRoute('/_app/settings/webhooks')({
  pendingComponent: () => <SettingsSkeleton />,
  head: () => ({ meta: [{ title: 'Webhooks – forkrail' }] }),
  component: WebhooksPage,
})


function WebhooksPage() {
  const { t: tr } = useTranslation()
  const role = useSuspenseQuery(q.shell()).data.user.role
  if (role !== 'Owner') return <SettingCard title={tr('nav.webhooks')} description={tr('settings.aSignedHttpPostToYour', { v0: say(tr('settings.routersDetect'), tr('settings.routerDetects')) })} hint={tr('settings.onlyAnOwnerOfTheTeam350')} />
  return <Webhooks />
}

function Webhooks() {
  const { t: tr, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.webhooks())
  const now = useNow(data.now, 60_000)
  const [editing, setEditing] = useState<Webhook | 'new' | null>(null)
  // Kept after the dialog closes, so it doesn't empty while it fades out.
  const [made, setMade] = useState<{ url: string; secret: string } | null>(null)
  const [showMade, setShowMade] = useState(false)
  const [deleting, setDeleting] = useState<Webhook | null>(null)
  const client = useQueryClient()
  const full = data.webhooks.length >= MAX_WEBHOOKS

  const remove = async (w: Webhook) => {
    try {
      await deleteWebhook({ data: { id: w.id } })
      await client.invalidateQueries({ queryKey: ['webhooks'] })
      toast.success(tr('settings.webhookDeleted'), { description: tr('settings.getsNothingMore', { v0: new URL(w.url).host }) })
    } catch (e) {
      toast.error(tr('settings.notDeleted'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      return false
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={tr('nav.webhooks')}
        description={tr('settings.aSignedHttpPostToYour', { v0: say(tr('settings.routersDetect'), tr('settings.routerDetects')) })}
        hint={full ? tr('settings.aTeamHasWebhooksAtMost', { v0: MAX_WEBHOOKS }) : tr('settings.ofEachDeliveryCarriesAnX', { v0: data.webhooks.length, v1: MAX_WEBHOOKS })}
        action={
          <Button size="sm" disabled={full} onClick={() => setEditing('new')}>
            <Plus />
            {tr('settings.addWebhook')}
          </Button>
        }
      />

      {data.webhooks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed px-6 py-12 text-center">
          <WebhookIcon className="size-5 text-subtle" />
          <p className="text-sm text-muted-foreground">{tr('settings.noWebhooksYet')}</p>
        </div>
      ) : (
        data.webhooks.map((w) => <WebhookCard key={w.id} w={w} now={now} onEdit={() => setEditing(w)} onDelete={() => setDeleting(w)} />)
      )}

      {editing && (
        <WebhookDialog
          webhook={editing === 'new' ? null : editing}
          projects={data.projects}
          onClose={() => setEditing(null)}
          onMade={(url, secret) => {
            setEditing(null)
            setMade({ url, secret })
            setShowMade(true)
          }}
        />
      )}

      <Dialog open={showMade} onOpenChange={setShowMade}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{tr('settings.yourWebhookSSigningSecret')}</DialogTitle>
            <DialogDescription>
              {tr('settings.copyItNowItIsnT')} <code className="font-mono text-xs whitespace-nowrap text-foreground">x-forkrail-signature</code> {tr('settings.headerWithIt')}
            </DialogDescription>
          </DialogHeader>
          <code className="block rounded-lg border bg-muted/40 px-3 py-2.5 font-mono text-xs break-all">{made?.secret}</code>
          <p className="truncate text-xs text-muted-foreground">{tr('settings.for')} {made?.url}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowMade(false)}>
              {tr('settings.done')}
            </Button>
            <CopyLink load={async () => made?.secret ?? ''} label={tr('settings.copySecret')} />
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {deleting && (
        <ConfirmDialog
          title={tr('settings.deleteThisWebhook')}
          description={tr('settings.getsNoMoreDeliveriesAndIts', { v0: deleting.url })}
          label={tr('settings.delete')}
          busy="Deleting…"
          destructive
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}

/* ── one webhook ─────────────────────────────────────────────── */

function WebhookCard({ w, now, onEdit, onDelete }: { w: Webhook; now: number; onEdit: () => void; onDelete: () => void }) {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const title = useProjectTitles()
  const [testing, setTesting] = useState(false)
  const [open, setOpen] = useState(false)

  const test = async () => {
    setTesting(true)
    try {
      const r = await testWebhook({ data: { id: w.id } })
      const answer = r.status === null ? tr('settings.noAnswer') : `${r.status}`
      if (r.ok) toast.success(tr('settings.answeredIn', { v0: answer, v1: ms(r.ms) }), { description: new URL(w.url).host })
      else toast.error(tr('settings.theTestEventWasnTTaken', { v0: answer, v1: r.ms ? tr('settings.afterMs', { time: ms(r.ms) }) : '' }), { description: r.error ? localizeError(r.error, i18n.language) : tr('settings.onlyAXxAnswerCountsAs'), duration: 15_000 })
      void client.invalidateQueries({ queryKey: ['webhooks'] })
    } catch (e) {
      toast.error(tr('settings.noTestEventSent'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl bg-card shadow-card">
      <div className="flex items-start gap-3 px-5 py-4">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
          <WebhookIcon className="size-4 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-sm" title={w.url}>
            {w.url}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {w.projects === 'all' ? tr('settings.allProjects') : w.projects.length === 1 ? title(w.projects[0]) : tr('settings.projects', { v0: w.projects.length, v1: w.projects.map((p) => title(p)).join(', ') })}
            {w.createdAt ? tr('settings.added', { v0: ago(w.createdAt, now, i18n.language) }) : ''}
            {w.createdBy ? tr('settings.by374', { v0: w.createdBy }) : ''}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {w.events.map((e) => (
              <Tag key={e} title={e}>
                {tr('settings.hook_' + e.replaceAll('.', '_'), { defaultValue: eventLabel(e) })}
              </Tag>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="sm" variant="outline" className="hidden sm:inline-flex" disabled={testing} onClick={() => void test()}>
            {testing ? <Loader2 className="animate-spin" /> : <Send />}
            {tr('settings.sendTestEvent')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={tr('settings.actionsFor', { v0: w.url })}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={onEdit}>{tr('settings.edit')}</DropdownMenuItem>
              <DropdownMenuItem className="sm:hidden" disabled={testing} onSelect={() => void test()}>
                {tr('settings.sendTestEvent')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copyText(w.url, tr)}>{tr('settings.copyUrl')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                {tr('settings.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="flex w-full items-center gap-2 border-t bg-muted/40 px-5 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground">
          <span className="min-w-0 flex-1">
            <LastDelivery last={w.last} now={now} />
          </span>
          <span className="flex shrink-0 items-center gap-1 font-medium">
            <span className="hidden sm:inline">{tr('settings.recentDeliveries')}</span>
            <span className="sm:hidden">{tr('settings.deliveries')}</span>
            <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>{open && <Deliveries id={w.id} now={now} />}</CollapsibleContent>
      </Collapsible>
    </section>
  )
}

function LastDelivery({ last, now }: { last: Webhook['last']; now: number }) {
  const { t: tr, i18n } = useTranslation()
  if (!last) return <span className="block truncate">{tr('settings.noDeliveriesYet')}</span>
  return (
    <span className="flex min-w-0 items-center gap-2" title={dateTime(last.at, i18n.language)}>
      <Tag tone={last.ok ? 'success' : 'error'}>{last.status ?? tr('settings.noAnswer382')}</Tag>
      <span className="min-w-0 truncate">
        {last.type === 'test' ? tr('settings.testEvent') : tr('settings.hook_' + last.type.replaceAll('.', '_'), { defaultValue: eventLabel(last.type) })}, {ago(last.at, now, i18n.language)}
        {last.error ? `: ${localizeError(last.error, i18n.language)}` : ''}
      </span>
    </span>
  )
}

function Deliveries({ id, now }: { id: string; now: number }) {
  const { t: tr, i18n } = useTranslation()
  const { data, error, isPending } = useQuery(q.webhookDeliveries(id))
  if (error) return <p className="border-t px-5 py-4 text-sm text-error">{tr('settings.theDeliveriesCouldnTBeRead')} {localizeError((error as Error).message, i18n.language)}</p>
  if (isPending || !data) {
    return (
      <div className="flex flex-col gap-2 border-t px-5 py-4">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-4/5 opacity-60" />
      </div>
    )
  }
  if (!data.deliveries.length) return <p className="border-t px-5 py-4 text-sm text-muted-foreground">{tr('settings.nothingDeliveredInTheLastDays')}</p>
  return (
    <div className="overflow-x-auto border-t">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="py-2.5 pr-3 pl-5 font-medium">{tr('settings.when')}</th>
            <th className="px-3 py-2.5 font-medium">{tr('settings.event')}</th>
            <th className="px-3 py-2.5 font-medium">{tr('settings.answer')}</th>
            <th className="px-3 py-2.5 text-right font-medium">{tr('settings.took')}</th>
            <th className="py-2.5 pr-5 pl-3 text-right font-medium">{tr('settings.try')}</th>
          </tr>
        </thead>
        <tbody>
          {data.deliveries.map((d: WebhookDelivery) => (
            <tr key={d.id} className="border-b align-top last:border-0">
              <td className="py-2.5 pr-3 pl-5 text-xs whitespace-nowrap text-muted-foreground" title={dateTime(d.at, i18n.language)}>
                {ago(d.at, now, i18n.language)}
              </td>
              <td className="px-3 py-2.5">
                <span className="whitespace-nowrap">{d.type === 'test' ? tr('settings.testEvent') : tr('settings.hook_' + d.type.replaceAll('.', '_'), { defaultValue: eventLabel(d.type) })}</span>
                {d.error && <span className="mt-0.5 block text-xs text-error">{localizeError(d.error, i18n.language)}</span>}
              </td>
              <td className="px-3 py-2.5">
                <Tag tone={d.ok ? 'success' : 'error'}>{d.status ?? tr('settings.noAnswer382')}</Tag>
              </td>
              <td className="tnum px-3 py-2.5 text-right text-xs whitespace-nowrap text-muted-foreground">{ms(d.ms)}</td>
              <td className="tnum py-2.5 pr-5 pl-3 text-right text-xs text-muted-foreground">{d.attempt}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ── add or edit ─────────────────────────────────────────────── */

function WebhookDialog({ webhook, projects, onClose, onMade }: { webhook: Webhook | null; projects: string[]; onClose: () => void; onMade: (url: string, secret: string) => void }) {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const [url, setUrl] = useState(webhook?.url ?? '')
  const [events, setEvents] = useState<string[]>(webhook?.events ?? ['deployment.succeeded', 'deployment.error'])
  const [scope, setScope] = useState<'all' | 'some'>(webhook && webhook.projects !== 'all' ? 'some' : 'all')
  const [chosen, setChosen] = useState<string[]>(webhook && webhook.projects !== 'all' ? webhook.projects : [])
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState(false)
  const title = useProjectTitles()

  const typed = url.trim()
  const problem = typed ? webhookUrlProblem(typed) : tr('settings.theEndpointSAddress')
  const ready = !problem && events.length > 0 && (scope === 'all' || chosen.length > 0)
  // A project is found by either name: the one it's shown by, or its id, which the webhook keeps.
  const shown = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return projects.filter((p) => p.includes(needle) || title(p).includes(needle))
  }, [projects, filter, title])
  const toggle = (list: string[], value: string, on: boolean) => (on ? [...new Set([...list, value])] : list.filter((v) => v !== value))

  const submit = async () => {
    if (!ready) return
    setBusy(true)
    const input = { url: typed, events, projects: scope === 'all' ? ('all' as const) : chosen }
    try {
      if (webhook) {
        await updateWebhook({ data: { id: webhook.id, ...input } })
        toast.success(tr('settings.webhookSaved'), { description: tr('settings.itsSecretStaysTheSame') })
        onClose()
      } else {
        const r = await createWebhook({ data: input })
        onMade(r.webhook.url, r.secret)
      }
      await client.invalidateQueries({ queryKey: ['webhooks'] })
    } catch (e) {
      toast.error(webhook ? tr('settings.notSaved') : tr('settings.noWebhookAdded'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{webhook ? tr('settings.editWebhook') : tr('settings.addAWebhook')}</DialogTitle>
          <DialogDescription>{webhook ? tr('settings.changeWhereItGoesAndWhat') : tr('settings.eachDeliveryIsAPostSigned')}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setTouched(true)
            void submit()
          }}
        >
          <FieldGroup className="scroll-thin -mx-6 max-h-[calc(100dvh-15rem)] gap-5 overflow-y-auto px-6 py-1">
            <Field>
              <FieldLabel htmlFor="webhook-url">{tr('settings.endpointUrl')}</FieldLabel>
              <Input
                id="webhook-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onBlur={() => setTouched(true)}
                placeholder="https://example.com/api/forkrail"
                className="font-mono text-xs"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={touched && !!problem}
                autoFocus={!webhook}
              />
              {touched && problem && <FieldDescription className="text-xs text-error">{localizeError(problem, i18n.language)}</FieldDescription>}
            </Field>

            <Field>
              <FieldLabel>{tr('settings.events')}</FieldLabel>
              {WEBHOOK_GROUPS.filter((g) => eventsAt(onServer).some((e) => e.group === g.group)).map(({ group, label }) => (
                <div key={group}>
                  <p className="mb-1.5 text-xs text-muted-foreground">{group === 'Install' && onServer ? tr('settings.theServerNoProjectSentTo') : tr('settings.hook_' + group, { defaultValue: label })}</p>
                  <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                    {eventsAt(onServer).filter((e) => e.group === group).map((e) => (
                      <label key={e.value} className="flex min-w-0 items-start gap-2.5 text-sm">
                        <Checkbox className="mt-0.5" checked={events.includes(e.value)} onCheckedChange={(on) => setEvents((list) => toggle(list, e.value, on === true))} />
                        <span className="min-w-0">
                          <span className="block">{tr('settings.hook_' + e.value.replaceAll('.', '_'), { defaultValue: e.label })}</span>
                          <span className="block font-mono text-xs break-all text-subtle">{e.value}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              {touched && !events.length && <FieldDescription className="text-xs text-error">{tr('settings.chooseAtLeastOneEvent')}</FieldDescription>}
            </Field>

            <Field>
              <FieldLabel>{tr('settings.projects404')}</FieldLabel>
              <RadioGroup value={scope} onValueChange={(v) => setScope(v as 'all' | 'some')} className="gap-2">
                <label className="flex items-center gap-2.5 text-sm">
                  <RadioGroupItem value="all" />
                  {tr('settings.allProjectsThoseMadeLaterToo')}
                </label>
                <label className="flex items-center gap-2.5 text-sm">
                  <RadioGroupItem value="some" />
                  {tr('settings.onlyTheProjectsChosen')}
                </label>
              </RadioGroup>
              {scope === 'some' && (
                <div className="mt-1 rounded-xl border">
                  <InputGroup className="rounded-b-none border-0 border-b">
                    <InputGroupAddon>
                      <Search />
                    </InputGroupAddon>
                    <InputGroupInput value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={tr('settings.findAProject')} aria-label={tr('settings.findAProject')} autoComplete="off" />
                  </InputGroup>
                  <div className="scroll-thin grid max-h-44 gap-x-4 gap-y-2 overflow-y-auto p-3 sm:grid-cols-2">
                    {shown.map((p) => (
                      <label key={p} className="flex min-w-0 items-center gap-2.5 text-sm">
                        <Checkbox checked={chosen.includes(p)} onCheckedChange={(on) => setChosen((list) => toggle(list, p, on === true))} />
                        <span className="truncate">{title(p)}</span>
                      </label>
                    ))}
                    {!shown.length && <p className="text-sm text-muted-foreground">{tr('settings.noProjectMatches')}</p>}
                  </div>
                </div>
              )}
              {scope === 'some' && <FieldDescription className="text-xs">{chosen.length ? tr('settings.chosen', { v0: chosen.length }) : tr('settings.chooseAtLeastOne')}</FieldDescription>}
            </Field>

            {!webhook && <Verification />}
          </FieldGroup>
          <DialogFooter className="mt-5">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {tr('settings.cancel')}
            </Button>
            <Button type="submit" disabled={busy || (touched && !ready)}>
              {busy && <Loader2 className="animate-spin" />}
              {webhook ? tr('settings.save') : tr('settings.addWebhook')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** How an endpoint checks that a delivery is the install's. */
function Verification() {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="rounded-xl border">
      <CollapsibleTrigger className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-medium">
        {tr('settings.howToCheckADelivery')}
        <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-3 border-t px-4 py-3 text-sm text-muted-foreground">
          <ul className="flex list-disc flex-col gap-1.5 pl-4">
            <li>
              {tr('settings.eachPostCarries')} <code className="font-mono text-xs text-foreground">x-forkrail-signature</code>{tr('settings.theHmacShaOfTheRaw')}
            </li>
            <li>
              {tr('settings.theBodyIsJson')} <code className="font-mono text-xs text-foreground">{'{"id", "type", "createdAt", "payload", "region"}'}</code>.
            </li>
            <li>{tr('settings.answerWithAnyXxWithinSeconds')}</li>
          </ul>
          <pre className="scroll-thin overflow-x-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed text-foreground">{VERIFY_SNIPPET}</pre>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
