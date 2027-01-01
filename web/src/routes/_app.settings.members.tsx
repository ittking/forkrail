import { localizeError } from '#/i18n/errors'
import { useTranslation } from 'react-i18next'
import { useEffect, useState, type ReactNode } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient, useSuspenseQuery } from '#/lib/react-query'
import { Link2, Loader2, Lock, UserMinus } from 'lucide-react'
import { toast } from 'sonner'

import { Copyable } from '#/components/common'
import { SettingCard } from '#/components/settings'
import { Face } from '#/components/project-logo'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '#/components/ui/dialog'
import { Input } from '#/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { addMember, findGithubUser, invitePerson, newSignInLink, q, removeMember, setMemberRole } from '#/lib/api'
import type { Member } from '#/lib/data/types'
import { ago, useNow } from '#/lib/format'
import { INSTALL, onServer, say } from '#/lib/place'
import { SettingsSkeleton } from '#/components/skeletons'

export const Route = createFileRoute('/_app/settings/members')({
  pendingComponent: () => <SettingsSkeleton />,
  component: Members,
})

const ROLES = [
  { value: 'member', label: 'settings.member', can: 'settings.deploysPromotesAndRollsBackAnd' },
  { value: 'developer', label: 'settings.developer', can: 'settings.deploysPreviewsAndChangesTheirEnv' },
  { value: 'viewer', label: 'settings.viewer', can: 'settings.seesEverythingAndChangesNothing' },
  { value: 'owner', label: 'settings.owner', can: 'settings.doesEverythingAMemberDoesAnd' },
]

/** One line for each role, in the order of how much it may do. */
function WhatRolesDo() {
  const { t: tr } = useTranslation()
  return (
    <dl className="grid max-w-2xl gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[6.5rem_1fr]">
      {['owner', 'member', 'developer', 'viewer'].map((value) => {
        const r = ROLES.find((x) => x.value === value)!
        return (
          <div key={r.value} className="contents">
            <dt className="font-medium">{tr(r.label)}</dt>
            <dd className="text-muted-foreground">{tr(r.can)}</dd>
          </div>
        )
      })}
    </dl>
  )
}

/** `value`, once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

function useRefresh() {
  const client = useQueryClient()
  return () => Promise.all([client.invalidateQueries({ queryKey: ['team-settings'] }), client.invalidateQueries({ queryKey: ['shell'] })])
}

function Members() {
  const { t: tr, i18n } = useTranslation()
  const { data } = useSuspenseQuery(q.teamSettings())
  const now = useNow(data.now, 60_000)
  const [removing, setRemoving] = useState<Member | null>(null)
  const [link, setLink] = useState<{ name: string; link: string } | null>(null)
  return (
    <div className="flex flex-col gap-6">
      {data.manage ? (
        onServer ? (
          <AddToServer github={data.github} />
        ) : (
          <AddMember />
        )
      ) : (
        <SettingCard
          title={tr('settings.members')}
          description={onServer ? tr('settings.everyoneHereHasOneOfFour') : tr('settings.everyoneHereSignsInWithTheir')}
          hint={data.stored ? tr('settings.anOwnerOfTheTeamAdds') : tr('settings.membersAreKeptInTheS', { v0: (i18n.language === 'zh-CN' ? (onServer ? '服务器' : '系统') : INSTALL) })}
        >
          <WhatRolesDo />
        </SettingCard>
      )}

      <section className="overflow-hidden rounded-2xl bg-card shadow-card">
        <div className="border-b px-5 py-3.5">
          <h2 className="title">
            {tr('settings.people', { count: data.members.length })}
          </h2>
        </div>
        {data.members.map((m) => (
          <MemberRow key={m.id ?? m.github} m={m} now={now} manage={data.manage} me={data.me} onRemove={() => setRemoving(m)} onLink={setLink} />
        ))}
      </section>
      {link && <LinkDialog {...link} onClose={() => setLink(null)} />}
      {removing && <RemoveDialog m={removing} self={removing.id === data.me} onClose={() => setRemoving(null)} />}
    </div>
  )
}

/** On a server of one's own: by a GitHub account, once GitHub is connected, or by a name and a link. */
function AddToServer({ github }: { github: boolean }) {
  const { t: tr } = useTranslation()
  const [byName, setByName] = useState(!github)
  const other = github && (
    <button type="button" onClick={() => setByName(!byName)} className="font-medium text-foreground underline-offset-4 hover:underline">
      {byName ? tr('settings.addThemByGithubAccount') : tr('settings.addSomeoneWithoutGithub')}
    </button>
  )
  return byName ? <InvitePerson other={other} /> : <AddMember other={other} />
}

function InvitePerson({ other }: { other: ReactNode }) {
  const { t: tr, i18n } = useTranslation()
  const refresh = useRefresh()
  const [name, setName] = useState('')
  const [role, setRole] = useState('member')
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<{ name: string; link: string } | null>(null)
  const invite = async () => {
    if (!name.trim() || busy) return
    setBusy(true)
    try {
      const { link } = await invitePerson({ data: { name, role } })
      setLink({ name: name.trim(), link })
      setName('')
      await refresh()
    } catch (e) {
      toast.error(tr('settings.notAdded'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingCard
      title={tr('settings.addAMember')}
      description={tr('settings.giveThemANameToSign')}
      hint={other || tr('settings.withGithubConnectedPeopleCanSign')}
      action={
        <Button size="sm" disabled={!name.trim() || busy} onClick={invite}>
          {busy && <Loader2 className="animate-spin" />}
          {tr('settings.addAndGetTheLink')}
        </Button>
      }
    >
      <form
        className="flex max-w-xl flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void invite()
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('settings.nameOrEmailAddress')} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={64} className="min-w-0 flex-1" aria-label={tr('settings.nameOrEmailAddress')} />
        <RoleSelect value={role} onChange={setRole} />
      </form>
      <div className="mt-5 border-t pt-4">
        <WhatRolesDo />
      </div>
      {link && <LinkDialog {...link} onClose={() => setLink(null)} />}
    </SettingCard>
  )
}

/** A link that signs one person in once: shown now and never again. */
function LinkDialog({ name, link, onClose }: { name: string; link: string; onClose: () => void }) {
  const { t: tr } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tr('settings.sendThisLinkTo')} {name}</DialogTitle>
          <DialogDescription>{tr('settings.whoeverOpensItIsSignedIn')} {name}{tr('settings.itWorksOnceWithinThreeDays')}</DialogDescription>
        </DialogHeader>
        <Copyable text={link} className="min-w-0 break-all" />
        <DialogFooter>
          <Button onClick={onClose}>{tr('settings.done')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function RoleSelect({ value, onChange }: { value: string; onChange: (role: string) => void }) {
  const { t: tr } = useTranslation()
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-36" aria-label={tr('settings.role')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROLES.map((r) => (
          <SelectItem key={r.value} value={r.value}>
            {tr(r.label)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function AddMember({ other }: { other?: ReactNode }) {
  const { t: tr, i18n } = useTranslation()
  const refresh = useRefresh()
  const [typed, setTyped] = useState('')
  const [role, setRole] = useState('member')
  const [busy, setBusy] = useState(false)
  const login = typed.trim().replace(/^@/, '')
  const valid = /^[A-Za-z0-9-]{1,39}$/.test(login)
  const settled = useSettled(login, 400)
  const ready = valid && settled === login
  // Shown before anything is added: a mistyped username is somebody else's account.
  const found = useQuery({
    queryKey: ['github-user', settled.toLowerCase()],
    queryFn: () => findGithubUser({ data: { login: settled } }),
    enabled: ready,
    staleTime: 60_000,
    retry: false,
  })
  const person = ready && found.data && !found.data.organization && !found.data.already ? found.data : null

  const add = async () => {
    if (!person) return
    setBusy(true)
    try {
      await addMember({ data: { login: person.login, role } })
      toast.success(tr('settings.canSignInNow', { v0: person.name ?? person.login }), { description: tr('settings.withTheGithubAccountAs', { v0: person.login, v1: (i18n.language === 'zh-CN' ? tr('nav.' + role.charAt(0).toUpperCase() + role.slice(1)) : role === 'owner' ? tr('settings.anOwner') : `a ${role}`) }) })
      setTyped('')
      await refresh()
    } catch (e) {
      toast.error(tr('settings.notAdded'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingCard
      title={tr('settings.addAMember')}
      description={tr('settings.anyoneYouAddSignsInWith')}
      hint={other || tr('settings.theyNeedNoInvitationOnceAdded')}
      action={
        <Button size="sm" disabled={!person || busy} onClick={add}>
          {busy && <Loader2 className="animate-spin" />}
          {tr('settings.add')}
        </Button>
      }
    >
      <form
        className="flex max-w-xl flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={tr('settings.githubUsername')} autoComplete="off" spellCheck={false} className="min-w-0 flex-1" aria-label={tr('settings.githubUsername')} aria-describedby="found-user" />
        <RoleSelect value={role} onChange={setRole} />
      </form>
      <div id="found-user" aria-live="polite" className="mt-3 flex min-h-10 items-center gap-3 text-sm">
        {!login ? null : !valid ? (
          <span className="text-muted-foreground">{tr('settings.aGithubUsernameHasLettersDigits')}</span>
        ) : !ready || found.isPending ? (
          <span className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {tr('settings.lookingOnGithub')}
          </span>
        ) : found.isError ? (
          <span className="text-error">{localizeError((found.error as Error).message, i18n.language)}</span>
        ) : !found.data ? (
          <span className="text-muted-foreground">{tr('settings.githubHasNoAccountNamed')} {login}.</span>
        ) : (
          <>
            <Face name={found.data.name ?? found.data.login} src={found.data.avatar} className="size-10" />
            <span className="min-w-0">
              <span className="block truncate font-medium">{found.data.name ?? found.data.login}</span>
              <span className="block truncate text-xs text-muted-foreground">
                github.com/{found.data.login}
                {found.data.organization ? tr('settings.anOrganizationNotAPerson') : found.data.already ? tr('settings.alreadyAMember') : ''}
              </span>
            </span>
          </>
        )}
      </div>
      <div className="mt-2 border-t pt-4">
        <WhatRolesDo />
      </div>
    </SettingCard>
  )
}

function MemberRow({ m, now, manage, me, onRemove, onLink }: { m: Member; now: number; manage: boolean; me: number | null; onRemove: () => void; onLink: (link: { name: string; link: string }) => void }) {
  const { t: tr, i18n } = useTranslation()
  const refresh = useRefresh()
  const [busy, setBusy] = useState(false)
  const self = m.id !== undefined && m.id === me
  const changeable = manage && m.id !== undefined && !m.install
  const makeLink = async () => {
    if (m.id === undefined) return
    setBusy(true)
    try {
      onLink({ name: m.name, link: (await newSignInLink({ data: { id: m.id } })).link })
    } catch (e) {
      toast.error(tr('settings.noLinkMade'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  const change = async (role: string) => {
    if (m.id === undefined) return
    setBusy(true)
    try {
      await setMemberRole({ data: { id: m.id, role } })
      toast.success(tr('settings.isNow', { v0: m.name, v1: (i18n.language === 'zh-CN' ? tr('nav.' + role.charAt(0).toUpperCase() + role.slice(1)) : role === 'owner' ? tr('settings.anOwner') : `a ${role}`) }))
      await refresh()
    } catch (e) {
      toast.error(tr('settings.roleNotChanged'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex items-center gap-3 border-b px-5 py-3 last:border-0">
      <Face name={m.name} src={m.avatar} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{m.name}</span>
          {self && (
            <Badge variant="secondary" className="font-normal">
              {tr('settings.you')}
            </Badge>
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {m.github ? `github.com/${m.github}` : tr('settings.noGithubAccountHere')}
          {m.pending ? tr('settings.hasnTSignedInYet') : m.lastSeenAt ? tr('settings.lastHere', { v0: ago(m.lastSeenAt, now, i18n.language) }) : ''}
          {m.joinedAt ? tr('settings.added', { v0: ago(m.joinedAt, now, i18n.language) }) : ''}
        </p>
      </div>
      {m.install && (
        <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex" title={tr('settings.oneOfTheSOwnersOnly', { v0: (i18n.language === 'zh-CN' ? (onServer ? '服务器' : '系统') : INSTALL), v1: say(tr('settings.awsAccount'), tr('settings.server')), v2: m.github })}>
          <Lock className="size-3.5" />
          {say(tr('settings.install'), tr('settings.server'))} {tr('settings.owner246')}
        </span>
      )}
      {changeable ? (
        <Select value={m.role.toLowerCase()} onValueChange={change} disabled={busy}>
          <SelectTrigger size="sm" className="w-32" aria-label={tr('settings.sRole', { v0: m.name })}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLES.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {tr(r.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Badge variant="outline" className="font-normal">
          {tr('nav.' + m.role, { defaultValue: m.role })}
        </Badge>
      )}
      {manage && !self && m.github === null && m.id !== undefined && (
        <Button variant="ghost" size="icon-sm" onClick={makeLink} disabled={busy} aria-label={tr('settings.aNewSignInLinkFor', { v0: m.name })} title={tr('settings.aNewSignInLink')}>
          <Link2 />
        </Button>
      )}
      {m.id !== undefined && !m.install && (manage || self) && (
        <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label={self ? tr('settings.leaveTheTeam') : tr('settings.remove', { v0: m.name })} title={self ? tr('settings.leaveTheTeam') : tr('settings.remove', { v0: m.name })}>
          <UserMinus />
        </Button>
      )}
    </div>
  )
}

function RemoveDialog({ m, self, onClose }: { m: Member; self: boolean; onClose: () => void }) {
  const { t: tr, i18n } = useTranslation()
  const refresh = useRefresh()
  const [busy, setBusy] = useState(false)
  const remove = async () => {
    if (m.id === undefined) return
    setBusy(true)
    try {
      await removeMember({ data: { id: m.id } })
      if (self) {
        window.location.assign('/sign-in')
        return
      }
      toast.success(tr('settings.isRemoved', { v0: m.name }), { description: tr('settings.theyReSignedOutEverywhereWithin') })
      await refresh()
      onClose()
    } catch (e) {
      toast.error(tr('settings.notRemoved'), { description: localizeError((e as Error).message, i18n.language), duration: 15_000 })
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{self ? tr('settings.leaveTheTeam255') : tr('settings.remove256', { v0: m.name })}</DialogTitle>
          <DialogDescription>
            {self
              ? tr('settings.youLlBeSignedOutAnd')
              : tr('settings.isSignedOutAndCanT', { v0: m.name, v1: m.github ? ` (github.com/${m.github})` : '' })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr('settings.cancel')}
          </Button>
          <Button variant="destructive" onClick={remove} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {self ? tr('settings.leave') : tr('settings.remove261')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
