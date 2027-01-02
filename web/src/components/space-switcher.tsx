import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Layers, Loader2, Plus, Search, Upload, X } from 'lucide-react'

import { SPACE_AVATAR_ACCEPT, SpaceAvatarError, prepareSpaceAvatar, type SpaceAvatarIssue } from '#/lib/space-avatar'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '#/components/ui/dialog'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '#/components/ui/empty'
import { Field, FieldError, FieldLabel } from '#/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '#/components/ui/input-group'
import { Input } from '#/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '#/components/ui/popover'
import { spaceRequest, type SpaceSummary, type SpaceView } from '#/lib/spaces'
import { cn } from '#/lib/utils'
import { SpaceAvatar } from './space-avatar'

const words = {
  en: {
    workspaces: 'Workspaces',
    switcher: 'Switch workspace',
    search: 'Search workspaces',
    noMatches: 'No matching workspaces.',
    noWorkspaces: 'You don’t have a workspace yet.',
    create: 'Create workspace',
    creating: 'Creating…',
    cancel: 'Cancel',
    createDescription: 'Choose a display name. The workspace ID is generated automatically.',
    name: 'Workspace name',
    nameRequired: 'Enter a workspace name.',
    invalidName: 'Enter a valid workspace name.',
    avatar: 'Workspace avatar',
    avatarHint: 'Optional. PNG, JPEG or WebP. Square images look best.',
    uploadAvatar: 'Upload avatar',
    changeAvatar: 'Change avatar',
    removeAvatar: 'Remove avatar',
    avatarUnsupported: 'Choose a PNG, JPEG or WebP image.',
    avatarTooLarge: 'That image is too large. Choose one under 10 MB.',
    avatarUnreadable: 'Could not read that image. Try another file.',
    avatarEncodeFailed: 'Could not prepare that image. Try another file.',
    forbidden: 'You don’t have permission to create a workspace.',
    signIn: 'Sign in again to continue.',
    failed: 'Couldn’t create the workspace. Please try again.',
    firstDescription: 'Create a workspace to start organizing your apps.',
    inviteDescription: 'Ask a workspace administrator to invite you.',
  },
  'zh-CN': {
    workspaces: '工作空间',
    switcher: '切换工作空间',
    search: '搜索工作空间',
    noMatches: '没有匹配的工作空间。',
    noWorkspaces: '你还没有工作空间。',
    create: '创建工作空间',
    creating: '正在创建…',
    cancel: '取消',
    createDescription: '填写空间名称，系统会自动生成固定的空间 ID。',
    name: '工作空间名称',
    nameRequired: '请输入工作空间名称。',
    invalidName: '请输入有效的工作空间名称。',
    avatar: '工作空间头像',
    avatarHint: '可选。支持 PNG、JPEG 或 WebP，正方形图片效果最佳。',
    uploadAvatar: '上传头像',
    changeAvatar: '更换头像',
    removeAvatar: '移除头像',
    avatarUnsupported: '请选择 PNG、JPEG 或 WebP 格式的图片。',
    avatarTooLarge: '图片过大，请选择 10 MB 以内的图片。',
    avatarUnreadable: '无法读取该图片，请换一个文件重试。',
    avatarEncodeFailed: '无法处理该图片，请换一个文件重试。',
    forbidden: '你没有创建工作空间的权限。',
    signIn: '请重新登录后继续。',
    failed: '无法创建工作空间，请重试。',
    firstDescription: '创建一个工作空间，开始管理应用。',
    inviteDescription: '请联系工作空间管理员，请对方邀请你加入。',
  },
} as const

function useSpaceWords() {
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  return words[language.startsWith('zh') ? 'zh-CN' : 'en']
}

const workspacePath = (id: string) => '/w/' + encodeURIComponent(id)

type SpaceWords = (typeof words)['en'] | (typeof words)['zh-CN']

function avatarIssueMessage(text: SpaceWords, issue: SpaceAvatarIssue) {
  if (issue === 'unsupported') return text.avatarUnsupported
  if (issue === 'sourceTooLarge') return text.avatarTooLarge
  if (issue === 'unreadable') return text.avatarUnreadable
  return text.avatarEncodeFailed
}

function WorkspaceLink({ space, current }: { space: SpaceSummary; current: boolean }) {
  return (
    <Link
      to={workspacePath(space.id) + '/dashboard'}
      aria-current={current ? 'true' : undefined}
      className={cn(
        'flex min-w-0 items-center gap-2.5 text-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
        'rounded-lg px-2 py-2 hover:bg-muted',
        current && 'bg-muted/60',
      )}
    >
      <SpaceAvatar name={space.name} avatar={space.avatar} fallback="layers" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{space.name}</span>
        <span className="block truncate text-xs text-muted-foreground">{space.domain ?? workspacePath(space.id)}</span>
      </span>
      {current && <Check className="size-4 shrink-0" aria-hidden />}
    </Link>
  )
}

const menuAction =
  'flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring'

export function SpaceSwitcher({ view }: { view: SpaceView }) {
  const text = useSpaceWords()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const workspaceList = useRef<HTMLUListElement>(null)
  const movingToDialog = useRef(false)
  const { current, spaces, canCreate } = view
  const query = search.trim().toLowerCase()
  const matches = query
    ? spaces.filter((space) => [space.name, space.id, space.domain].some((value) => value?.toLowerCase().includes(query)))
    : spaces
  const spaceId = current?.id ?? ''

  useEffect(() => {
    setOpen(false)
    setCreating(false)
    setSearch('')
  }, [spaceId, view.user.id])

  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) setSearch('')
  }

  return (
    <Dialog open={creating} onOpenChange={setCreating}>
      <Popover open={open} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="ghost"
            size="icon"
            className="hover:bg-sidebar-accent"
            title={current?.name ?? text.switcher}
            aria-label={current ? text.switcher + ' · ' + current.name : text.switcher}
          >
            <SpaceAvatar
              name={current?.name}
              avatar={current?.avatar}
              className="size-[26px] rounded-md bg-card text-xs font-semibold shadow-sm"
            />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('a')) changeOpen(false)
          }}
          align="start"
          side="bottom"
          sideOffset={6}
          aria-label={text.switcher}
          className="w-72 max-w-[calc(100vw-1.5rem)] gap-2 p-2"
          onCloseAutoFocus={(event) => {
            if (movingToDialog.current) event.preventDefault()
          }}
        >
          <InputGroup>
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label={text.search}
              placeholder={text.search}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown') return
                const link = workspaceList.current?.querySelector('a')
                if (link) {
                  event.preventDefault()
                  link.focus()
                }
              }}
            />
          </InputGroup>
          {matches.length ? (
            <ul ref={workspaceList} aria-label={text.workspaces} className="scroll-thin max-h-64 space-y-0.5 overflow-y-auto">
              {matches.map((space) => (
                <li key={space.id}>
                  <WorkspaceLink space={space} current={space.id === current?.id} />
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="px-2 py-4 text-center text-xs text-muted-foreground">
              {query ? text.noMatches : text.noWorkspaces}
            </p>
          )}
          {canCreate && (
            <div className="border-t pt-1.5">
              <button
                type="button"
                className={menuAction}
                onClick={() => {
                  movingToDialog.current = true
                  setCreating(true)
                  changeOpen(false)
                }}
              >
                <Plus className="size-4 shrink-0" aria-hidden />
                {text.create}
              </button>
            </div>
          )}
        </PopoverContent>
      </Popover>
      {canCreate && (
        <SpaceCreateContent
          onDone={() => setCreating(false)}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            movingToDialog.current = false
            trigger.current?.focus()
          }}
        />
      )}
    </Dialog>
  )
}

export function SpaceCreate({ view }: { view: SpaceView }) {
  const text = useSpaceWords()
  const [open, setOpen] = useState(false)
  if (!view.canCreate) return null
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button">
          <Plus aria-hidden />
          {text.create}
        </Button>
      </DialogTrigger>
      <SpaceCreateContent onDone={() => setOpen(false)} />
    </Dialog>
  )
}

type CreateIssue = 'nameRequired' | 'invalidName' | 'forbidden' | 'signIn' | 'failed'

function createIssue(error: unknown): CreateIssue {
  if (!(error instanceof Error)) return 'failed'
  const code = error.message
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (['invalid_name', 'bad_name'].includes(code)) return 'invalidName'
  if (['forbidden', 'not_allowed', 'create_disabled'].includes(code)) return 'forbidden'
  if (['unauthorized', 'not_signed_in', 'unauthenticated'].includes(code)) return 'signIn'
  return 'failed'
}

function SpaceCreateContent({
  onCloseAutoFocus,
  onDone,
}: {
  onCloseAutoFocus?: (event: Event) => void
  onDone?: () => void
}) {
  const text = useSpaceWords()
  const navigate = useNavigate()
  const id = useId()
  const fileRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [avatar, setAvatar] = useState<string | null>(null)
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarIssue, setAvatarIssue] = useState<SpaceAvatarIssue | null>(null)
  const [issue, setIssue] = useState<CreateIssue | null>(null)
  const [busy, setBusy] = useState(false)

  async function chooseAvatar(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    setAvatarIssue(null)
    setAvatarBusy(true)
    try {
      setAvatar(await prepareSpaceAvatar(file))
    } catch (error) {
      setAvatarIssue(error instanceof SpaceAvatarError ? error.issue : 'unreadable')
    } finally {
      setAvatarBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const cleanName = name.trim()
    if (!cleanName) return setIssue('nameRequired')
    setIssue(null)
    setBusy(true)
    try {
      const created = await spaceRequest<{ id: string }>('create', { name: cleanName, avatar })
      onDone?.()
      await navigate({ to: workspacePath(created.id) + '/dashboard' })
    } catch (error) {
      setIssue(createIssue(error))
      setBusy(false)
    }
  }

  const nameInvalid = issue === 'nameRequired' || issue === 'invalidName'
  return (
    <DialogContent
      showCloseButton={!busy}
      onCloseAutoFocus={onCloseAutoFocus}
      onEscapeKeyDown={(event) => {
        if (busy) event.preventDefault()
      }}
      onInteractOutside={(event) => {
        if (busy) event.preventDefault()
      }}
    >
      <DialogHeader>
        <DialogTitle>{text.create}</DialogTitle>
        <DialogDescription>{text.createDescription}</DialogDescription>
      </DialogHeader>
      <form noValidate onSubmit={submit} aria-busy={busy} className="flex flex-col gap-5">
        <Field>
          <FieldLabel htmlFor={id + '-avatar'}>{text.avatar}</FieldLabel>
          <div className="flex flex-wrap items-center gap-4">
            <SpaceAvatar name={name.trim() || '?'} avatar={avatar} className="size-16 rounded-xl text-lg" />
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
                  {avatar ? text.changeAvatar : text.uploadAvatar}
                </Button>
                {avatar && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy || avatarBusy}
                    onClick={() => {
                      setAvatar(null)
                      setAvatarIssue(null)
                    }}
                  >
                    <X aria-hidden />
                    {text.removeAvatar}
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{text.avatarHint}</p>
              {avatarIssue && (
                <p role="alert" className="text-xs text-destructive">
                  {avatarIssueMessage(text, avatarIssue)}
                </p>
              )}
            </div>
            <input
              ref={fileRef}
              id={id + '-avatar'}
              type="file"
              accept={SPACE_AVATAR_ACCEPT}
              className="sr-only"
              tabIndex={-1}
              disabled={busy || avatarBusy}
              onChange={chooseAvatar}
            />
          </div>
        </Field>
        <Field>
          <FieldLabel htmlFor={id + '-name'}>{text.name}</FieldLabel>
          <Input
            id={id + '-name'}
            value={name}
            required
            disabled={busy}
            aria-invalid={nameInvalid}
            aria-describedby={nameInvalid ? id + '-issue' : undefined}
            onChange={(event) => {
              setName(event.currentTarget.value)
              setIssue(null)
            }}
          />
        </Field>
        {issue && <FieldError id={id + '-issue'}>{text[issue]}</FieldError>}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={busy}>
              {text.cancel}
            </Button>
          </DialogClose>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" aria-hidden />}
            {busy ? text.creating : text.create}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

export function EmptyWorkspace({ view }: { view: SpaceView }) {
  const text = useSpaceWords()
  return (
    <section className="mx-auto w-full max-w-xl px-4 py-12">
      <Empty className="rounded-xl border bg-card shadow-card">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Layers aria-hidden />
          </EmptyMedia>
          <EmptyTitle>{text.noWorkspaces}</EmptyTitle>
          <EmptyDescription>{view.canCreate ? text.firstDescription : text.inviteDescription}</EmptyDescription>
        </EmptyHeader>
        {view.canCreate && (
          <EmptyContent>
            <SpaceCreate view={view} />
          </EmptyContent>
        )}
      </Empty>
    </section>
  )
}
