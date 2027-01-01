import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from './ui/dropdown-menu'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ellipsis, Loader2, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import { useSpaceShell } from '#/lib/space-shell-context'
import { Input } from './ui/input'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'

function useText() {
  const { i18n } = useTranslation()
  return (zh: string, en: string) => (i18n.language.startsWith('zh') ? zh : en)
}

export function ProjectUpload({ view, project, onUploaded }: { view: SpaceView; project: SpaceProject; onUploaded: () => void }) {
  const t = useText()
  const [pending, setPending] = useState(false)
  const { slug, role } = view.current!
  const preview = typeof document !== 'undefined' && document.documentElement.dataset.previewMail === 'true'
  const id = project.id
  async function upload(file?: File) {
    if (!file || pending) return
    if (!file.size || file.size > 16 * 1024 * 1024)
      return toast.error(t('请选择不超过 16 MB 的 ZIP 文件。', 'Select a ZIP file up to 16 MB.'))
    setPending(true)
    try {
      const response = await fetch('/api/spaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip', 'X-Orbit-Space': slug, 'X-Orbit-Project': id },
        body: file,
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      onUploaded()
      toast.success(preview ? t('本地模拟部署已记录。', 'Local simulation recorded.') : t('构建任务已提交。', 'Build submitted.'))
    } catch {
      toast.error(t('上传失败，请检查 ZIP 内容和空间权限。', 'Upload failed. Check the ZIP and workspace access.'))
    } finally {
      setPending(false)
    }
  }
  return (
    <>
      {!project.deleting && !view.buildsUnavailable && role !== 'viewer' && (
        <Button asChild disabled={pending}>
          <label className="cursor-pointer">
            {pending ? <Loader2 className="animate-spin" /> : <Upload />}
            {t('上传 ZIP', 'Upload ZIP')}
            <input
              className="sr-only"
              type="file"
              accept=".zip,application/zip"
              disabled={pending}
              onChange={(e) => {
                void upload(e.target.files?.[0])
                e.target.value = ''
              }}
            />
          </label>
        </Button>
      )}
    </>
  )
}

export function ProjectMenu({ view, project }: { view: SpaceView; project: SpaceProject }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const { refresh } = useSpaceShell()
  const [confirmation, setConfirmation] = useState('')
  const [open, setOpen] = useState(false)
  const t = useText()
  const [pending, setPending] = useState(false)
  const { slug, role } = view.current!
  const id = project.id
  if (!['owner', 'admin'].includes(role)) return null
  async function discard() {
    if (pending || confirmation !== project.name) return
    setPending(true)
    try {
      await spaceRequest('deleteProject', { slug, id, confirm: confirmation })
      toast.success(t('应用已删除', 'App deleted'))
      void refresh().catch(() => {})
      setOpen(false)
      setPending(false)
    } catch (error) {
      setPending(false)
      toast.error(
        error instanceof Error && error.message === 'forbidden'
          ? t('需要空间所有者或管理员权限。', 'Workspace owner or admin access is required.')
          : t(
              '清理未完成，部分资源可能已删除。请刷新后重试。',
              'Cleanup incomplete. Some resources may already be deleted. Refresh and retry.',
            ),
      )
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            type="button"
            variant="ghost"
            size="icon"
            className="size-6 shrink-0 rounded-md text-muted-foreground hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent"
            aria-label={t('更多操作', 'More actions') + ' · ' + project.name}
          >
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-36 rounded-lg"
          onCloseAutoFocus={(event) => {
            if (open) event.preventDefault()
          }}
        >
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setConfirmation('')
              setOpen(true)
            }}
          >
            <Trash2 />
            {t('删除应用', 'Delete app')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!pending) {
            setOpen(value)
            setConfirmation('')
          }
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t('删除应用', 'Delete app')} · {project.name}
            </DialogTitle>
            <DialogDescription>
              {t(
                '将停止服务并永久删除部署、环境变量、应用专属数据库、文件和配置，解除域名及代码源绑定。不会删除 GitHub 仓库或共享令牌。此操作无法撤销。',
                'Stops the service and permanently deletes deployments, environment variables, app-owned databases, files and configuration. Domains and source connections are detached. GitHub repositories and shared tokens are kept. This cannot be undone.',
              )}
            </DialogDescription>
          </DialogHeader>
          <label className="grid gap-2 text-sm">
            <span>
              {t('输入应用名称以确认删除', 'Enter the app name to confirm deletion')} <strong>{project.name}</strong>
            </span>
            <Input autoComplete="off" disabled={pending} value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
          </label>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => {
                setOpen(false)
                setConfirmation('')
              }}
            >
              {t('取消', 'Cancel')}
            </Button>
            <Button variant="destructive" disabled={pending || confirmation !== project.name} onClick={discard}>
              {pending && <Loader2 className="animate-spin" />}
              {t('确认删除', 'Confirm deletion')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
