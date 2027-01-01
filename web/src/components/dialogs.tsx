import { Trans, useTranslation } from 'react-i18next'
import { useEffect, useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { Link, useNavigate } from '@tanstack/react-router'
import { keepPreviousData, useQuery, useQueryClient } from '#/lib/react-query'
import { Cloud, CornerDownRight, GitBranch, Globe, Loader2, Server } from 'lucide-react'
import { toast } from 'sonner'

import { localizeError } from '#/i18n/errors'
import { askDomains, q } from '#/lib/api'
import { noteAdded, noteRemoved, placeholder } from '#/lib/domain-changes'
import type { Domain, DomainPlan } from '#/lib/data/types'
import { DOMAIN_REDIRECT_STATUSES, domainAnchor, domainFromInput, validBranch, validDomainEntry } from '#/lib/domains'
import { changesProjects, useRole } from '#/lib/roles'
import { projectNameProblem } from '#/lib/git'
import type { DomainView, DomainsOp } from '#/server/control'
import { cn } from '#/lib/utils'
import { Button } from '#/components/ui/button'
import { Checkbox } from '#/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '#/components/ui/field'
import { Input } from '#/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '#/components/ui/input-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { Segmented, Soon } from './common'
import { useProjectTitles } from './project-name'
import { ConfirmDialog } from './staged'

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)

/** Keep name validation in the shared Git helper and translate its result here. */
export function localizedProjectNameProblem(name: string, taken: string[], t: TFunction, language: string): string | null {
  const problem = projectNameProblem(name, taken)
  if (!problem) return null
  switch (problem) {
    case 'Lowercase letters, digits and dashes, up to 40, not starting or ending with a dash.': return t('create.projectNameFormat')
    case "It ends like a deployment's id (a dash and 8 hex digits), so its address could be another project's deployment.": return t('create.projectNameDeployment')
    case "It holds -git-, which a branch's address has (<project>-git-<branch>), so it could be another project's branch.": return t('create.projectNameBranch')
    case `${name} is kept for the install's own addresses.`: return t('create.projectNameReserved', { name })
    case `A project named ${name} exists already.`: return t('create.projectNameTaken', { name })
    default: return localizeError(problem, language)
  }
}

export function projectMemberMessage(role: ReturnType<typeof useRole>, action: string, t: TFunction) {
  return t('create.membersOnly', { role: t(role === 'Developer' ? 'create.permissionDeveloper' : 'create.permissionViewer'), action })
}

/** Where a team's apps run. The choice cards are shared with new projects. */
export function HostingChoice({ value, onChange }: { value: 'own-aws' | 'forkrail-cloud'; onChange: (v: 'own-aws' | 'forkrail-cloud') => void }) {
  const { t } = useTranslation()
  const options = [
    { value: 'own-aws' as const, icon: Server, title: t('nav.aws'), body: t('create.hostingAws') },
    { value: 'forkrail-cloud' as const, icon: Cloud, title: t('nav.cloud'), body: t('create.hostingCloud') },
  ]
  return (
    <div role="radiogroup" aria-label={t('create.hostingLabel')} className="grid gap-2 sm:grid-cols-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex flex-col gap-1.5 rounded-lg border p-3 text-left transition-colors hover:bg-muted/60',
            value === o.value && 'border-signal-line bg-signal-soft ring-1 ring-signal-line',
          )}
        >
          <span className="flex items-center gap-2 text-sm font-medium text-foreground">
            <o.icon className={cn('size-4', value === o.value ? 'text-signal-ink' : 'text-muted-foreground')} />
            {o.title}
          </span>
          <span className="text-xs leading-relaxed text-muted-foreground">{o.body}</span>
        </button>
      ))}
    </div>
  )
}

export function CreateTeamDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [hosting, setHosting] = useState<'own-aws' | 'forkrail-cloud'>('own-aws')
  const slug = slugify(name)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('create.createTeamTitle')}</DialogTitle>
          <DialogDescription>{t('create.createTeamDescription')}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            // Teams come with accounts.
            e.preventDefault()
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="team-name">{t('create.teamName')}</FieldLabel>
              <Input id="team-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme" autoFocus />
            </Field>
            <Field>
              <FieldLabel htmlFor="team-slug">{t('create.teamUrl')}</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText>forkrail.com/</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput id="team-slug" value={slug} readOnly placeholder="acme" />
              </InputGroup>
            </Field>
            <Field>
              <FieldLabel>{t('create.hostingLabel')}</FieldLabel>
              <HostingChoice value={hosting} onChange={setHosting} />
            </Field>
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('create.cancel')}
            </Button>
            <Button type="submit" disabled>
              {t('nav.createTeam')}
              <Soon />
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ── domains ─────────────────────────────────────────────────── */

/**
 * Ask for a change to the domains through the control function, then fetch
 * what shows them again. A domain added or removed shows as such at once (see
 * lib/domain-changes.ts); the list is asked again a moment later, when every
 * server reads the routing table after the change. Resolves to how the domain
 * stands, or null after toasting why it was refused.
 */
export function useDomainChange() {
  const { i18n } = useTranslation()
  const client = useQueryClient()
  return async function change(request: DomainsOp, failure: string): Promise<DomainView | null> {
    try {
      const view = await askDomains(request)
      if (request.op === 'add') noteAdded(placeholder(view))
      if (request.op === 'remove') noteRemoved(view.name)
      // Shown at once: the lists re-render with the change on top.
      for (const [key, data] of client.getQueriesData<{ now: number; domains: Domain[] }>({ queryKey: ['domains'] })) {
        if (data) client.setQueryData(key, { ...data })
      }
      for (const key of ['domain-plan', 'project', 'project-names', 'settings', 'deployment', 'overview']) void client.invalidateQueries({ queryKey: [key] })
      setTimeout(() => void client.invalidateQueries({ queryKey: ['domains'] }), 1_200)
      return view
    } catch (e) {
      toast.error(failure, { description: localizeError(e instanceof Error ? e.message : String(e), i18n.language), duration: 15_000 })
      return null
    }
  }
}

type Mode = 'production' | 'branch' | 'redirect'

const MODES = [
  { value: 'production', icon: Globe, label: 'create.production' },
  { value: 'branch', icon: GitBranch, label: 'create.gitBranch' },
  { value: 'redirect', icon: CornerDownRight, label: 'create.redirect' },
] as const

/** A row of buttons, one of them chosen, wrapping when there are many: a redirect's target, its status. */
function Choices<T extends string | number>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; hint?: string }[] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'flex min-w-0 flex-col items-start rounded-xl border border-input bg-card px-3 py-1.5 text-left transition-colors hover:bg-muted',
            value === o.value && 'border-signal-line bg-signal-soft ring-1 ring-signal-line hover:bg-signal-soft',
          )}
        >
          <span className="max-w-full truncate text-sm font-medium text-foreground">{o.label}</span>
          {o.hint && <span className="text-xs text-muted-foreground">{o.hint}</span>}
        </button>
      ))}
    </div>
  )
}

/** What a domain does: three buttons, then what the chosen one needs, with a line of help at most. */
function ModeFields({
  mode,
  onMode,
  plan,
  project,
  self,
  branch,
  onBranch,
  target,
  onTarget,
  status,
  onStatus,
  noRedirect,
}: {
  mode: Mode
  onMode: (m: Mode) => void
  plan?: DomainPlan
  project: string
  self: string
  branch: string
  onBranch: (v: string) => void
  target: string
  onTarget: (v: string) => void
  status: number
  onStatus: (v: number) => void
  /** Why it can't redirect, when it can't. */
  noRedirect?: string
}) {
  const { t } = useTranslation()
  const b = branch.trim()
  const targets = (plan?.targets ?? []).filter((t) => t !== self)
  return (
    <Field>
      <FieldLabel>{t('create.domainMode')}</FieldLabel>
      <Segmented label={t('create.domainMode')} value={mode} onChange={onMode} options={MODES.map(({ value, icon: Icon, label }) => ({ value, label: <><Icon />{t(label)}</> }))} className="max-w-fit" />
      {mode === 'production' && <FieldDescription className="text-xs">{t('create.domainProductionHint')}</FieldDescription>}
      {mode === 'branch' &&
        (plan && !plan.git ? (
          <FieldDescription className="text-xs">
            <Trans i18nKey="create.domainConnectFirst" components={{ connect: <Link to="/projects/$project/settings" params={{ project }} search={{ section: 'git' }} className="underline underline-offset-4" /> }} values={{ project }} />
          </FieldDescription>
        ) : (
          <>
            <Input value={branch} onChange={(e) => onBranch(e.target.value)} placeholder="staging" aria-label={t('create.branch')} className="font-mono text-xs md:text-xs" spellCheck={false} aria-invalid={!!b && !validBranch(b)} />
            <FieldDescription className="text-xs">
              {b && !validBranch(b) ? t('create.domainInvalidBranch', { branch: JSON.stringify(b) }) : plan?.git && b === plan.git.branch ? t('create.domainProductionBranch') : t('create.domainNewestPreview')}
            </FieldDescription>
          </>
        ))}
      {mode === 'redirect' &&
        (noRedirect ? (
          <FieldDescription className="text-xs">{noRedirect}</FieldDescription>
        ) : (
          <div className="grid gap-3">
            {plan ? (
              <Choices label={t('create.domainRedirectTo')} value={target} onChange={onTarget} options={targets.map((t) => ({ value: t, label: t }))} />
            ) : (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" /> {t('create.domainLoadTargets')}
              </p>
            )}
            <Choices label={t('create.domainRedirectStatus')} value={status} onChange={onStatus} options={DOMAIN_REDIRECT_STATUSES.map((c) => ({ value: c, label: <span className="tnum">{c}</span>, hint: t(`create.redirectStatus${c}`) }))} />
            <FieldDescription className="text-xs">{t('create.domainRedirectHint')}</FieldDescription>
          </div>
        ))}
    </Field>
  )
}

/** In place of a change the asker's role doesn't allow: why. */
function MembersOnlyDialog({ title, what, onClose }: { title: string; what: string; onClose: () => void }) {
  const { t } = useTranslation()
  const role = useRole()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{projectMemberMessage(role, what, t)}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('create.close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The fields a mode needs are filled in. */
function complete(mode: Mode, branch: string, target: string, plan?: DomainPlan) {
  if (mode === 'branch') return !!plan?.git && validBranch(branch.trim())
  if (mode === 'redirect') return !!target
  return true
}

/**
 * Add a domain to a project (chosen here when there's none) and what it does.
 * For a registered domain or its www, the other one can be added beside it,
 * redirecting to it: two calls to the control function.
 */
export function AddDomainDialog({ open, onOpenChange, project }: { open: boolean; onOpenChange: (v: boolean) => void; project?: string }) {
  const { t } = useTranslation()
  const role = useRole()
  if (!open) return null
  if (!changesProjects(role)) return <MembersOnlyDialog title={t('create.domainAdd')} what={t('create.domainAddPermission')} onClose={() => onOpenChange(false)} />
  return <AddDomainForm project={project} onClose={() => onOpenChange(false)} />
}

function domainPlanProblem(problem: string, t: TFunction, language: string) {
  const publicSuffix = /^(.+) is a public suffix \(like co\.uk\), not a domain anyone registers$/.exec(problem)
  if (publicSuffix) return t('create.domainPublicSuffix', { domain: publicSuffix[1] })
  const ownHost = /^(.+) is under (.+), where projects get their hosts already$/.exec(problem)
  if (ownHost) return t('create.domainOwnHost', { domain: ownHost[1], base: ownHost[2] })
  return localizeError(problem, language)
}

function AddDomainForm({ project, onClose }: { project?: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const { data: projects = [] } = useQuery(q.projectNames())
  const title = useProjectTitles()
  const change = useDomainChange()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState(project ?? '')
  const [mode, setMode] = useState<Mode>('production')
  const [branch, setBranch] = useState('')
  const [target, setTarget] = useState('')
  const [status, setStatus] = useState(308)
  const [withPair, setWithPair] = useState(true)
  const domain = domainFromInput(name)
  const shaped = validDomainEntry(domain)
  // Asked once typing pauses: the server knows what's in the way and what the project's domains can do.
  const [asked, setAsked] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setAsked(shaped ? domain : ''), 250)
    return () => clearTimeout(t)
  }, [domain, shaped])
  const planQuery = useQuery({ ...q.domainPlan(asked, chosen), enabled: !!asked && !!chosen, placeholderData: keepPreviousData })
  const plan = planQuery.data && planQuery.data.domain === domain ? planQuery.data : undefined
  const targets = (plan?.targets ?? []).filter((t) => t !== domain)
  const to = targets.includes(target) ? target : (targets[0] ?? '')
  const pair = plan?.pair && !plan.pair.exists && mode !== 'redirect' && !plan.problem ? plan.pair.name : null
  const both = !!pair && withPair
  const problem = !domain
    ? null
    : !shaped
      ? t('create.domainInvalidName')
      : plan?.problem
        ? domainPlanProblem(plan.problem, t, i18n.language)
        : plan?.taken
          ? plan.taken === chosen
            ? t('create.domainAlreadyHere', { domain, project: chosen })
            : t('create.domainTaken', { domain, project: plan.taken })
          : null

  const submit = async () => {
    const what = mode === 'redirect' ? { redirect: { to, status } } : mode === 'branch' ? { branch: branch.trim() } : {}
    const main = await change({ op: 'add', domain, project: chosen, ...what }, t('create.domainAddFailed', { domain }))
    if (!main) return false
    const added = [main.name]
    if (both && pair) {
      const second = await change({ op: 'add', domain: pair, project: chosen, redirect: { to: main.name, status: 308 } }, t('create.domainAddFailed', { domain: pair }))
      if (second) added.push(second.name)
    }
    toast.success(t('create.domainAdded', { domains: new Intl.ListFormat(i18n.language).format(added) }), { description: t('create.domainSetDns') })
    void navigate({ to: '/projects/$project/domains', params: { project: chosen }, hash: domainAnchor(main.name) })
  }

  return (
    <ConfirmDialog
      wide
      title={t('create.domainAdd')}
      description={t('create.domainCertificate')}
      label={both ? t('create.domainAddTwo') : t('create.domainAddAction')}
      busy={t('create.adding')}
      disabled={!plan || !!problem || !chosen || !complete(mode, branch, to, plan)}
      onClose={onClose}
      onConfirm={submit}
    >
      {/* On a short screen the form scrolls and the buttons stay. */}
      <FieldGroup className="scroll-thin -mx-6 max-h-[calc(100dvh-14rem)] gap-5 overflow-y-auto px-6 py-1">
        <Field>
          <FieldLabel htmlFor="domain-name">{t('nav.domain')}</FieldLabel>
          <Input id="domain-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="example.com" autoFocus spellCheck={false} autoComplete="off" aria-invalid={!!problem} />
          {problem ? (
            <FieldDescription className="text-xs text-error">{problem}</FieldDescription>
          ) : plan?.wildcard ? (
            <FieldDescription className="text-xs">
              {t('create.domainWildcard', { base: domain.slice(2) })}
            </FieldDescription>
          ) : shaped && chosen && !plan ? (
            <FieldDescription className="flex items-center gap-1.5 text-xs">
              <Loader2 className="size-3.5 animate-spin" /> {t('create.domainChecking')}
            </FieldDescription>
          ) : null}
          {planQuery.isError && <FieldDescription className="text-xs text-error">{localizeError((planQuery.error as Error).message, i18n.language)}</FieldDescription>}
        </Field>
        {!project && (
          <Field>
            <FieldLabel>{t('create.project')}</FieldLabel>
            <Select value={chosen} onValueChange={setChosen}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder={t('create.chooseProject')} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {projects.map((p) => (
                  <SelectItem key={p.name} value={p.name}>
                    {title(p.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <ModeFields
          mode={mode}
          onMode={setMode}
          plan={plan}
          project={chosen}
          self={domain}
          branch={branch}
          onBranch={setBranch}
          target={to}
          onTarget={setTarget}
          status={status}
          onStatus={setStatus}
        />
        {pair && (
          <label className="flex items-center gap-2.5 text-sm">
            <Checkbox checked={withPair} onCheckedChange={(c) => setWithPair(c === true)} />
            <span>
              <Trans i18nKey="create.domainAddPair" components={{ domain: <span className="font-medium" /> }} values={{ pair }} />
            </span>
          </label>
        )}
      </FieldGroup>
    </ConfirmDialog>
  )
}

/** Change what a domain does: production, a branch's newest preview, or a redirect. */
export function EditDomainDialog({ d, domains, onClose }: { d: Domain; domains: Domain[]; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const role = useRole()
  const { data: plan } = useQuery(q.domainPlan(d.name, d.project))
  const change = useDomainChange()
  const [mode, setMode] = useState<Mode>(d.mode.kind)
  const [branch, setBranch] = useState(d.mode.kind === 'branch' ? d.mode.branch : '')
  const [target, setTarget] = useState(d.mode.kind === 'redirect' ? d.mode.to : '')
  const [status, setStatus] = useState(d.mode.kind === 'redirect' ? d.mode.status : 308)
  if (!changesProjects(role)) return <MembersOnlyDialog title={t('create.domainEdit', { domain: d.name })} what={t('create.domainEditPermission')} onClose={onClose} />
  // A domain others redirect to serves: it can't redirect itself.
  const from = domains.filter((x) => x.mode.kind === 'redirect' && x.mode.to === d.name).map((x) => x.name)
  const noRedirect = from.length ? t('create.domainRedirectBlocked', { domains: new Intl.ListFormat(i18n.language).format(from), count: from.length }) : undefined
  const targets = (plan?.targets ?? []).filter((t) => t !== d.name)
  const to = targets.includes(target) ? target : (targets[0] ?? '')
  const same =
    mode === d.mode.kind &&
    (mode === 'production' || (d.mode.kind === 'branch' && branch.trim() === d.mode.branch) || (d.mode.kind === 'redirect' && to === d.mode.to && status === d.mode.status))
  return (
    <ConfirmDialog
      wide
      title={t('create.domainEdit', { domain: d.name })}
      description={t('create.domainEditDescription')}
      label={t('create.save')}
      busy={t('create.saving')}
      disabled={same || !complete(mode, branch, to, plan) || (mode === 'redirect' && !!noRedirect)}
      onClose={onClose}
      onConfirm={async () => {
        const request: DomainsOp =
          mode === 'redirect'
            ? { op: 'update', domain: d.name, redirect: { to, status }, branch: null }
            : mode === 'branch'
              ? { op: 'update', domain: d.name, redirect: null, branch: branch.trim() }
              : { op: 'update', domain: d.name, redirect: null, branch: null }
        const r = await change(request, t('create.domainChangeFailed', { domain: d.name }))
        if (!r) return false
        toast.success(t('create.domainChanged', { domain: d.name }), {
          description: r.redirect ? t('create.domainRoutesTo', { target: r.redirect.to, status: r.redirect.status }) : r.branch ? t('create.domainServesBranch', { branch: r.branch }) : t('create.domainServesProduction'),
        })
      }}
    >
      <FieldGroup className="gap-5">
        <ModeFields
          mode={mode}
          onMode={setMode}
          plan={plan}
          project={d.project}
          self={d.name}
          branch={branch}
          onBranch={setBranch}
          target={to}
          onTarget={setTarget}
          status={status}
          onStatus={setStatus}
          noRedirect={noRedirect}
        />
      </FieldGroup>
    </ConfirmDialog>
  )
}
