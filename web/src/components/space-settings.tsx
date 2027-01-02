import { Link, useSearch } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Crown, Shield, CodeXml, Eye, Users, Search, Plus, Ellipsis, Loader2, Upload } from 'lucide-react'
import { SPACE_AVATAR_ACCEPT, SpaceAvatarError, prepareSpaceAvatar, type SpaceAvatarIssue } from '#/lib/space-avatar'
import { memberList, memberRoles as roles, type MemberStatus } from '#/lib/member-list'
import { Face } from './project-logo'
import { SpaceAvatar } from './space-avatar'
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui/dropdown-menu'
import { Copyable, Segmented } from '#/components/common'
import { SettingCard } from '#/components/settings'
import { ConfirmDialog } from '#/components/staged'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#/components/ui/select'
import { spaceRequest, type SpaceMember, type SpaceRole, type SpaceSummary, type SpaceView } from '#/lib/spaces'

const en = {
  owner: 'Owner',
  admin: 'Admin',
  developer: 'Developer',
  viewer: 'Viewer',
  members: 'Members',
  noMembers: 'No matching members.',
  all: 'All',
  joined: 'Joined',
  directory: 'All members',
  byRole: 'Filter by role',
  findMember: 'Search name or email',
  actions: 'Member actions',
  you: 'You',
  pending: 'Invitation pending',
  invite: 'Invite',
  inviteMember: 'Invite a member',
  email: 'Email address',
  role: 'Role',
  memberRole: 'Role for',
  inviteHint: 'Invitees join automatically when they sign in and verify this email address.',
  invited: 'Invitation saved.',
  roleUpdated: 'Role updated.',
  remove: 'Remove',
  revoke: 'Revoke invitation',
  removeTitle: 'Remove this member?',
  revokeTitle: 'Revoke this invitation?',
  removeHint: 'This person will lose access to this workspace.',
  revokeHint: 'Signing in with this email address will no longer accept the invitation.',
  removed: 'Member removed.',
  revoked: 'Invitation revoked.',
  leave: 'Leave workspace',
  leaveTitle: 'Leave this workspace?',
  leaveHint: 'You will lose access to this workspace.',
  lastOwner: 'Every workspace needs at least one owner.',
  lastOwnerLeave: 'Assign another owner before leaving. Every workspace needs at least one owner.',
  workspaceName: 'Workspace name',
  name: 'Name',
  nameHint: 'The name members see when they switch workspaces.',
  workspaceAvatar: 'Workspace avatar',
  avatarHint: 'Upload an image to use as this workspace’s avatar. PNG, JPEG or WebP.',
  uploadAvatar: 'Upload avatar',
  changeAvatar: 'Change avatar',
  removeAvatar: 'Remove avatar',
  avatarUpdated: 'Workspace avatar updated.',
  avatarRemoved: 'Workspace avatar removed.',
  invalidAvatar: 'The avatar image is not valid. Choose another file.',
  avatarUnsupported: 'Choose a PNG, JPEG or WebP image.',
  avatarTooLarge: 'That image is too large. Choose one under 10 MB.',
  avatarUnreadable: 'Could not read that image. Try another file.',
  avatarEncodeFailed: 'Could not prepare that image. Try another file.',
  ownerOnly: 'Only a workspace owner can change this setting.',
  save: 'Save',
  renamed: 'Workspace name saved.',
  domains: 'Default domain',
  domain: 'Domain name',
  domainHint: 'Set a custom default domain for this workspace.',
  defaultDomainHint: 'Without a custom domain, this workspace uses the instance’s apps domain.',
  appsDomain: 'Instance apps domain',
  activeDomain: 'Current custom domain',
  noDomain: 'No custom domain is configured.',
  requestRecord: 'Get TXT record',
  renewRecord: 'Get new TXT record',
  addRecord: 'Add this TXT record in your DNS settings, then verify it here. A new record replaces the previous one.',
  recordName: 'Record name',
  recordValue: 'Value',
  recordDomain: 'Domain to verify',
  verify: 'Verify TXT record',
  verified: 'Domain verified.',
  removeDomain: 'Remove custom domain',
  removeDomainTitle: 'Remove the custom domain?',
  removeDomainHint: 'The workspace will use the instance’s apps domain.',
  domainRemoved: 'Custom domain removed.',
  noRecord: 'Could not get the TXT record. Try again.',
  actionFailed: 'Could not complete the action. Try again.',
  refreshFailed: 'Change saved. Reload the page to see the latest information.',
  forbidden: 'You do not have permission to make this change.',
  invalidEmail: 'Enter a valid email address.',
  invalidName: 'Enter a valid workspace name.',
  invalidDomain: 'Enter a domain name without a scheme or path.',
  invalidRole: 'Choose a role you can assign.',
  duplicate: 'This email is already a member or has a pending invitation.',
  domainInUse: 'This domain is already in use.',
  reservedDomain: 'This domain is reserved by the instance.',
  dnsUnverified: 'The TXT record could not be verified yet. Check the record and try again.',
  expiredRecord: 'This verification request is no longer active. Get a new TXT record and verify it again.',
  conflict: 'Someone else updated this workspace. Reload to see the latest information.',
  notFound: 'This workspace or member could not be found. Reload to check for changes.',
  working: 'Working…',
}

const zh: typeof en = {
  owner: '所有者',
  admin: '管理员',
  developer: '开发者',
  viewer: '查看者',
  members: '成员',
  noMembers: '没有符合条件的成员。',
  all: '全部',
  joined: '已加入',
  directory: '全部成员',
  byRole: '按角色筛选',
  findMember: '搜索姓名或邮箱',
  actions: '成员操作',
  you: '你',
  pending: '待接受邀请',
  invite: '邀请',
  inviteMember: '邀请成员',
  email: '邮箱地址',
  role: '角色',
  memberRole: '角色，成员为',
  inviteHint: '受邀者登录并验证该邮箱后，将自动加入工作空间。',
  invited: '邀请已保存。',
  roleUpdated: '角色已更新。',
  remove: '移除',
  revoke: '撤销邀请',
  removeTitle: '移除这位成员？',
  revokeTitle: '撤销此邀请？',
  removeHint: '此成员将失去对工作空间的访问权限。',
  revokeHint: '使用此邮箱登录后，将无法再接受此邀请。',
  removed: '成员已移除。',
  revoked: '邀请已撤销。',
  leave: '退出工作空间',
  leaveTitle: '退出此工作空间？',
  leaveHint: '你将失去对此工作空间的访问权限。',
  lastOwner: '每个工作空间至少需要一位所有者。',
  lastOwnerLeave: '退出前请先指定另一位所有者。每个工作空间至少需要一位所有者。',
  workspaceName: '工作空间名称',
  name: '名称',
  nameHint: '成员切换工作空间时看到的名称。',
  workspaceAvatar: '工作空间头像',
  avatarHint: '上传一张图片作为工作空间头像，支持 PNG、JPEG 或 WebP。',
  uploadAvatar: '上传头像',
  changeAvatar: '更换头像',
  removeAvatar: '移除头像',
  avatarUpdated: '工作空间头像已更新。',
  avatarRemoved: '已移除工作空间头像。',
  invalidAvatar: '头像图片无效，请更换文件。',
  avatarUnsupported: '请选择 PNG、JPEG 或 WebP 格式的图片。',
  avatarTooLarge: '图片过大，请选择 10 MB 以内的图片。',
  avatarUnreadable: '无法读取该图片，请换一个文件重试。',
  avatarEncodeFailed: '无法处理该图片，请换一个文件重试。',
  ownerOnly: '只有工作空间所有者可以更改此设置。',
  save: '保存',
  renamed: '工作空间名称已保存。',
  domains: '默认域名',
  domain: '域名',
  domainHint: '为此工作空间设置自定义默认域名。',
  defaultDomainHint: '未设置自定义域名时，此工作空间使用实例的应用域名。',
  appsDomain: '实例应用域名',
  activeDomain: '当前自定义域名',
  noDomain: '尚未设置自定义域名。',
  requestRecord: '获取 TXT 记录',
  renewRecord: '获取新的 TXT 记录',
  addRecord: '请先在 DNS 设置中添加以下 TXT 记录，再回到这里验证。获取新记录后，旧记录将失效。',
  recordName: '记录名称',
  recordValue: '记录值',
  recordDomain: '待验证域名',
  verify: '验证 TXT 记录',
  verified: '域名验证通过。',
  removeDomain: '移除自定义域名',
  removeDomainTitle: '移除自定义域名？',
  removeDomainHint: '此工作空间将使用实例的应用域名。',
  domainRemoved: '已移除自定义域名。',
  noRecord: '未能获取 TXT 记录，请重试。',
  actionFailed: '操作未完成，请重试。',
  refreshFailed: '更改已保存，请刷新页面查看最新信息。',
  forbidden: '你没有权限执行此操作。',
  invalidEmail: '请输入有效的邮箱地址。',
  invalidName: '请输入有效的工作空间名称。',
  invalidDomain: '请输入域名，无需协议或路径。',
  invalidRole: '请选择你有权分配的角色。',
  duplicate: '此邮箱已是成员或已有待接受的邀请。',
  domainInUse: '此域名已被使用。',
  reservedDomain: '此域名由当前实例保留。',
  dnsUnverified: '暂时无法验证 TXT 记录。请检查记录后重试。',
  expiredRecord: '此次验证已失效。请获取新的 TXT 记录后重新验证。',
  conflict: '其他人已更新此工作空间，请刷新页面查看最新信息。',
  notFound: '找不到此工作空间或成员，请刷新页面查看是否有变动。',
  working: '处理中…',
}

type Text = typeof en
type Props = { view: SpaceView; tab: 'members' | 'settings'; refresh: () => Promise<void> }
type PanelProps = { view: SpaceView; space: SpaceSummary; text: Text; refresh: Props['refresh'] }
type Change = 'invite' | 'role' | 'remove' | 'leave' | 'rename' | 'avatar' | 'domain' | 'verifyDomain'
type Challenge = { domain: string; record: string; value: string }
const ordinaryRoles: SpaceRole[] = ['developer', 'viewer']

function errorText(error: unknown, text: Text, action: Change) {
  const code = (error instanceof Error ? error.message : '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_')
  if (/^(last_owner|owner_required|cannot_remove_last_owner|cannot_leave_last_owner)$/.test(code)) return text.lastOwner
  if (/^(forbidden|owner_only|permission_denied|unauthorized|not_allowed)$/.test(code)) return text.forbidden
  if (/^(invalid_email|bad_email)$/.test(code)) return text.invalidEmail
  if (/^(invalid_name|bad_name)$/.test(code)) return text.invalidName
  if (/^(invalid_avatar|bad_avatar)$/.test(code)) return text.invalidAvatar
  if (/^(invalid_role|bad_role)$/.test(code)) return text.invalidRole
  if (/^(invalid_domain|bad_domain)$/.test(code)) return action === 'verifyDomain' ? text.expiredRecord : text.invalidDomain
  if (/^(already_member|already_invited|member_exists|invite_exists)$/.test(code)) return text.duplicate
  if (/^(domain_taken|domain_in_use|domain_exists)$/.test(code)) return text.domainInUse
  if (code === 'reserved_domain') return text.reservedDomain
  if (code === 'conflict') return text.conflict
  if (
    /^(dns_pending|dns_not_verified|dns_not_found|dns_not_ready|dns_mismatch|txt_not_found|txt_mismatch|domain_not_verified|verification_failed)$/.test(
      code,
    )
  )
    return text.dnsUnverified
  if (/^(not_found|member_not_found|space_not_found)$/.test(code)) return text.notFound
  return text.actionFailed
}

function useChange({ space, refresh, text }: PanelProps) {
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  async function run<T>(action: Change, data: Record<string, unknown> = {}, success?: string, applied?: (answer: T) => void) {
    if (working.current) return false
    working.current = true
    setBusy(true)
    try {
      let answer: T
      try {
        answer = await spaceRequest<T>(action, { ...data, slug: space.slug })
      } catch (error) {
        toast.error(errorText(error, text, action))
        // The invite may already be pending if sending the email failed.
        if (action === 'invite') await refresh().catch(() => {})
        return false
      }
      applied?.(answer)
      try {
        await refresh()
        if (success) toast.success(success)
      } catch {
        toast.error(text.refreshFailed)
      }
      return true
    } finally {
      working.current = false
      setBusy(false)
    }
  }
  return { busy, run }
}

export function SpaceSettings({ view, tab, refresh }: Props) {
  const { i18n } = useTranslation()
  const text = (i18n.resolvedLanguage ?? i18n.language ?? 'en').toLowerCase().startsWith('zh') ? zh : en
  if (!view.current) return null
  const props = { view, space: view.current, refresh, text }
  switch (tab) {
    case 'members':
      return <Members key={props.space.id} {...props} />
    case 'settings':
      return (
        <div key={props.space.id} className="space-y-6">
          <WorkspaceAvatar {...props} />
          <WorkspaceName {...props} />
          <Domains {...props} />
        </div>
      )
  }
}

function RolePicker({
  id,
  value,
  choices,
  label,
  text,
  disabled,
  onChange,
}: {
  id?: string
  value: SpaceRole
  choices: SpaceRole[]
  label: string
  text: Text
  disabled: boolean
  onChange: (role: SpaceRole) => void
}) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        const role = choices.find((choice) => choice === next)
        if (role) onChange(role)
      }}
    >
      <SelectTrigger id={id} aria-label={label} className="min-w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {choices.map((role) => (
          <SelectItem key={role} value={role}>
            {text[role]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const roleIcons = { owner: Crown, admin: Shield, developer: CodeXml, viewer: Eye }
export function MemberNavigation({ view, close }: { view: SpaceView; close: () => void }) {
  const { i18n } = useTranslation()
  const text = i18n.language.startsWith('zh') ? zh : en
  const { role } = useSearch({ from: '/w/$' })
  const space = view.current!
  const item = (filter?: SpaceRole) => {
    const Icon = filter ? roleIcons[filter] : Users
    const count = filter ? view.members.filter((m) => m.role === filter).length : view.members.length
    return (
      <Link
        key={filter ?? 'all'}
        to="/w/$"
        params={{ _splat: space.id + '/members' }}
        search={{ role: filter }}
        activeOptions={{ exact: true, explicitUndefined: true }}
        onClick={close}
        aria-current={filter === role ? 'page' : undefined}
        className="flex h-7 items-center gap-2 rounded-lg px-2 text-[13px] text-sidebar-foreground transition-colors hover:bg-sidebar-accent/60 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring aria-[current=page]:bg-card aria-[current=page]:font-medium aria-[current=page]:inset-ring aria-[current=page]:inset-ring-input"
      >
        <Icon className="size-3.5" />
        {filter ? text[filter] : text.directory}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">{count}</span>
      </Link>
    )
  }
  return (
    <nav aria-label={text.members}>
      {item()}
      <h3 className="mt-5 flex h-7 items-center px-2 text-xs font-semibold text-muted-foreground">{text.byRole}</h3>
      <div className="space-y-px">{roles.map(item)}</div>
    </nav>
  )
}

function Members(props: PanelProps) {
  const { space, view, text } = props
  const { busy, run } = useChange(props)
  const id = useId()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<SpaceRole>('viewer')
  const [confirmation, setConfirmation] = useState<SpaceMember | 'leave' | null>(null)
  const owner = space.role === 'owner'
  const manager = owner || space.role === 'admin'
  const choices = owner ? roles : ordinaryRoles
  const owners = view.members.filter((member) => member.role === 'owner' && !member.pending).length
  const lastOwner = owner && owners <= 1
  const myEmail = view.user.email.trim().toLowerCase()

  const { role: filterRole } = useSearch({ from: '/w/$' })
  const [status, setStatus] = useState<MemberStatus>('all')
  const [query, setQuery] = useState('')
  const [inviting, setInviting] = useState(false)
  const { counts, rows } = memberList(view.members, filterRole, status, query)
  return (
    <div className="min-w-0">
      <header className="mb-7 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{filterRole ? text[filterRole] : text.members}</h1>
        {manager && (
          <Dialog
            open={inviting}
            onOpenChange={(v) => {
              if (!busy) {
                setInviting(v)
                setEmail('')
                setRole('viewer')
              }
            }}
          >
            <DialogTrigger asChild>
              <Button>
                <Plus />
                {text.inviteMember}
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{text.inviteMember}</DialogTitle>
                <DialogDescription>{text.inviteHint}</DialogDescription>
              </DialogHeader>
              <form
                className="grid gap-4"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!email.trim() || !choices.includes(role)) return
                  void run('invite', { email: email.trim(), role }, text.invited, () => {
                    setEmail('')
                    setInviting(false)
                  })
                }}
              >
                <div className="grid min-w-52 flex-1 gap-2">
                  <Label htmlFor={id + '-email'}>{text.email}</Label>
                  <Input
                    id={id + '-email'}
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    disabled={busy}
                    onChange={(event) => setEmail(event.target.value)}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor={id + '-role'}>{text.role}</Label>
                  <RolePicker
                    id={id + '-role'}
                    label={text.role}
                    choices={choices}
                    value={role}
                    disabled={busy}
                    text={text}
                    onChange={setRole}
                  />
                </div>
                <Button type="submit" disabled={busy || !email.trim()}>
                  {text.invite}
                </Button>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </header>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto">
          <Segmented<MemberStatus>
            value={status}
            onChange={setStatus}
            label={text.members}
            options={[
              { value: 'all', label: text.all, count: counts.all },
              { value: 'active', label: text.joined, count: counts.active },
              { value: 'pending', label: text.pending, count: counts.pending },
            ]}
          />
        </div>
        <div className="relative w-full sm:w-52">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label={text.findMember}
            placeholder={text.findMember}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="border-transparent bg-muted pl-8"
          />
        </div>
      </div>
      <div className="rounded-xl bg-card shadow-card">
        {rows.length ? (
          <ul className="divide-y">
            {rows.map((member) => {
              const RoleIcon = roleIcons[member.role]
              const self = !member.pending && member.email.trim().toLowerCase() === myEmail
              const protectedOwner = member.role === 'owner' && !member.pending && owners <= 1
              const manage = !self && !protectedOwner && (owner || (manager && ordinaryRoles.includes(member.role)))
              return (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
                  <Face name={member.name || member.email} className="size-8 shrink-0" />
                  <div className="min-w-0 flex-1 basis-48">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="max-w-full break-all text-sm font-medium">{member.name || member.email}</span>
                      {self && <Badge variant="outline">{text.you}</Badge>}
                      {member.pending && <Badge variant="secondary">{text.pending}</Badge>}
                    </div>
                    {member.name && <div className="mt-0.5 break-all text-xs text-muted-foreground">{member.email}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {manage ? (
                      <RolePicker
                        label={`${text.memberRole} ${member.email}`}
                        choices={choices}
                        value={member.role}
                        disabled={busy}
                        text={text}
                        onChange={(next) => {
                          if (next !== member.role) void run('role', { id: member.id, role: next }, text.roleUpdated)
                        }}
                      />
                    ) : (
                      <span className="inline-flex items-center gap-2 text-[13px]">
                        <RoleIcon className="size-3.5" />
                        {text[member.role]}
                      </span>
                    )}
                    {(manage || self) && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label={text.actions + ' · ' + member.email}>
                            <Ellipsis />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {self && lastOwner && <p className="max-w-56 px-2 py-1.5 text-xs text-muted-foreground">{text.lastOwnerLeave}</p>}
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={busy || (self && lastOwner)}
                            onSelect={() => setConfirmation(self ? 'leave' : member)}
                          >
                            {self ? text.leave : member.pending ? text.revoke : text.remove}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <p role="status" className="p-8 text-center text-sm text-muted-foreground">
            {text.noMembers}
          </p>
        )}
      </div>
      {confirmation === 'leave' && (
        <ConfirmDialog
          title={text.leaveTitle}
          description={text.leaveHint}
          label={text.leave}
          busy={text.working}
          destructive
          onClose={() => setConfirmation(null)}
          onConfirm={async () => {
            if (lastOwner || !(await run('leave'))) return false
            window.location.replace('/')
          }}
        />
      )}
      {confirmation && confirmation !== 'leave' && (
        <ConfirmDialog
          title={confirmation.pending ? text.revokeTitle : text.removeTitle}
          description={
            <>
              {confirmation.pending ? text.revokeHint : text.removeHint} <strong className="break-all">{confirmation.email}</strong>
            </>
          }
          label={confirmation.pending ? text.revoke : text.remove}
          busy={text.working}
          destructive
          onClose={() => setConfirmation(null)}
          onConfirm={() => run('remove', { id: confirmation.id }, confirmation.pending ? text.revoked : text.removed)}
        />
      )}
    </div>
  )
}

function avatarIssueMessage(text: Text, issue: SpaceAvatarIssue) {
  if (issue === 'unsupported') return text.avatarUnsupported
  if (issue === 'sourceTooLarge') return text.avatarTooLarge
  if (issue === 'unreadable') return text.avatarUnreadable
  return text.avatarEncodeFailed
}

function WorkspaceAvatar(props: PanelProps) {
  const { space, text } = props
  const { busy, run } = useChange(props)
  const fileRef = useRef<HTMLInputElement>(null)
  const id = useId()
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarIssue, setAvatarIssue] = useState<SpaceAvatarIssue | null>(null)
  const mayEdit = space.role === 'owner'

  async function chooseAvatar(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file || busy || avatarBusy) return
    setAvatarIssue(null)
    setAvatarBusy(true)
    try {
      const avatar = await prepareSpaceAvatar(file)
      await run('avatar', { avatar }, text.avatarUpdated)
    } catch (error) {
      setAvatarIssue(error instanceof SpaceAvatarError ? error.issue : 'unreadable')
    } finally {
      setAvatarBusy(false)
    }
  }

  return (
    <SettingCard title={text.workspaceAvatar} description={text.avatarHint}>
      <div className="flex flex-wrap items-center gap-4">
        <SpaceAvatar name={space.name} avatar={space.avatar} className="size-16 rounded-xl text-lg" />
        {mayEdit && (
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy || avatarBusy}
                onClick={() => fileRef.current?.click()}
              >
                {avatarBusy ? <Loader2 className="animate-spin" aria-hidden /> : <Upload aria-hidden />}
                {space.avatar ? text.changeAvatar : text.uploadAvatar}
              </Button>
              {space.avatar && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy || avatarBusy}
                  onClick={() => void run('avatar', { avatar: null }, text.avatarRemoved)}
                >
                  {text.removeAvatar}
                </Button>
              )}
            </div>
            <input
              ref={fileRef}
              id={id}
              type="file"
              accept={SPACE_AVATAR_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              disabled={busy || avatarBusy}
              onChange={chooseAvatar}
            />
            {avatarIssue && (
              <p role="alert" className="text-xs text-destructive">
                {avatarIssueMessage(text, avatarIssue)}
              </p>
            )}
          </div>
        )}
      </div>
      {!mayEdit && <p className="mt-3 text-xs text-muted-foreground">{text.ownerOnly}</p>}
    </SettingCard>
  )
}

function WorkspaceName(props: PanelProps) {
  const { space, text } = props
  const { busy, run } = useChange(props)
  const [draft, setDraft] = useState<string | null>(null)
  const id = useId()
  const name = draft ?? space.name
  const mayEdit = space.role === 'owner'
  return (
    <SettingCard title={text.workspaceName} description={text.nameHint}>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (!mayEdit || !name.trim() || name.trim() === space.name) return
          void run('rename', { name: name.trim() }, text.renamed)
        }}
      >
        <div className="grid min-w-52 flex-1 gap-2">
          <Label htmlFor={id}>{text.name}</Label>
          <Input id={id} required value={name} readOnly={!mayEdit} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
        </div>
        {mayEdit && (
          <Button type="submit" disabled={busy || !name.trim() || name.trim() === space.name}>
            {text.save}
          </Button>
        )}
      </form>
      {!mayEdit && <p className="mt-3 text-xs text-muted-foreground">{text.ownerOnly}</p>}
    </SettingCard>
  )
}

function Domains(props: PanelProps) {
  const { view, space, text } = props
  const { busy, run } = useChange(props)
  const id = useId()
  const mayEdit = space.role === 'owner'
  const [draft, setDraft] = useState<string | null>(null)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    setChallenge(view.pendingDomain ?? null)
  }, [view.pendingDomain])
  const keep = setChallenge
  const domain = (draft ?? challenge?.domain ?? space.domain ?? '').trim().toLowerCase().replace(/\.$/, '')

  return (
    <SettingCard title={text.domains} description={text.domainHint}>
      <dl className="mb-4 grid gap-2 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <dt className="text-muted-foreground">{text.appsDomain}</dt>
          <dd className="break-all font-mono text-xs">{view.appsDomain || '—'}</dd>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <dt className="text-muted-foreground">{text.activeDomain}</dt>
          <dd className={space.domain ? 'break-all font-mono text-xs' : 'text-sm'}>{space.domain || text.noDomain}</dd>
        </div>
      </dl>
      {mayEdit ? (
        <>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (!domain) return
              void run<Pick<Challenge, 'record' | 'value'>>('domain', { domain }, undefined, (answer) => {
                if (typeof answer?.record !== 'string' || typeof answer.value !== 'string' || !answer.record || !answer.value) {
                  toast.error(text.noRecord)
                  return
                }
                keep({ domain, record: answer.record, value: answer.value })
                setDraft(null)
              })
            }}
          >
            <div className="grid min-w-52 flex-1 gap-2">
              <Label htmlFor={id}>{text.domain}</Label>
              <Input
                id={id}
                required
                autoCapitalize="none"
                spellCheck={false}
                placeholder={document.documentElement.dataset.previewMail === 'true' ? 'apps.example.test' : 'apps.example.com'}
                value={draft ?? challenge?.domain ?? space.domain ?? ''}
                disabled={busy}
                onChange={(event) => setDraft(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy || !domain}>
              {domain === challenge?.domain ? text.renewRecord : text.requestRecord}
            </Button>
          </form>
          {challenge && (
            <div className="mt-4 rounded-xl border bg-muted/30 p-4">
              <p className="text-sm">
                {' '}
                {document.documentElement.dataset.previewMail === 'true'
                  ? document.documentElement.lang.startsWith('zh')
                    ? '本地预览只模拟 .test 域名验证，无需修改 DNS。'
                    : 'Local preview simulates verification for .test domains only. No DNS changes are required.'
                  : text.addRecord}
              </p>
              <dl className="mt-3 grid gap-2 text-xs">
                <div className="grid gap-0.5">
                  <dt className="text-muted-foreground">{text.recordDomain}</dt>
                  <dd className="break-all font-mono">{challenge.domain}</dd>
                </div>
                <div className="grid gap-0.5">
                  <dt className="text-muted-foreground">{text.recordName}</dt>
                  <dd className="min-w-0">
                    <Copyable text={challenge.record} display={<span className="break-all whitespace-normal">{challenge.record}</span>} />
                  </dd>
                </div>
                <div className="grid gap-0.5">
                  <dt className="text-muted-foreground">{text.recordValue}</dt>
                  <dd className="min-w-0">
                    <Copyable text={challenge.value} display={<span className="break-all whitespace-normal">{challenge.value}</span>} />
                  </dd>
                </div>
              </dl>
            </div>
          )}
          {(challenge || space.domain) && (
            <div className="mt-4 flex flex-wrap gap-2">
              {challenge && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    void run('verifyDomain', {}, text.verified, () => {
                      keep(null)
                      setDraft(null)
                    })
                  }}
                >
                  {text.verify}
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(true)}>
                {text.removeDomain}
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">{text.ownerOnly}</p>
      )}
      <p className="mt-3 text-xs text-muted-foreground">{text.defaultDomainHint}</p>
      {confirm && (
        <ConfirmDialog
          title={text.removeDomainTitle}
          description={text.removeDomainHint}
          label={text.removeDomain}
          busy={text.working}
          destructive
          onClose={() => setConfirm(false)}
          onConfirm={() =>
            run('domain', { domain: '' }, text.domainRemoved, () => {
              keep(null)
              setDraft(null)
            })
          }
        />
      )}
    </SettingCard>
  )
}
