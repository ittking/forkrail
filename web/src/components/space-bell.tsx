import { useState, useEffect, useRef, useCallback } from 'react'
import { Link, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Bell, Check, Loader2 } from 'lucide-react'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import type { NoticeFeed, Notice } from '#/server/space-notices'
import { replaceDetail } from '#/lib/space-navigation'
import { noticeActions } from '#/lib/space-notice-labels'
import { Button } from './ui/button'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'
import { cn } from '#/lib/utils'
export function SpaceBell({ view }: { view: SpaceView }) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const path = useRouterState({ select: (s) => s.location.pathname })
  const [open, show] = useState(false)
  const [onlyUnread, filter] = useState(false)
  const [feed, set] = useState<NoticeFeed>()
  const [busy, save] = useState(false)
  const [failed, fail] = useState(false)
  const slug = view.current!.slug
  const base = '/w/' + view.current!.id
  const seq = useRef(0)
  const load = useCallback(async () => {
    const n = ++seq.current
    try {
      const data = await spaceRequest<NoticeFeed>('notices', { slug, op: 'list', inbox: true })
      if (seq.current === n) {
        set(data)
        fail(false)
      }
    } catch {
      if (seq.current === n) {
        fail(true)
        set(undefined)
      }
    }
  }, [slug])
  useEffect(() => {
    void load()
    const timer = setInterval(() => {
      if (!document.hidden) void load()
    }, 60000)
    window.addEventListener('orbit:notices', load)
    return () => {
      seq.current++
      clearInterval(timer)
      window.removeEventListener('orbit:notices', load)
    }
  }, [load])
  useEffect(() => show(false), [path])
  async function read(notice?: Notice) {
    if (busy || notice?.read) return
    save(true)
    try {
      await spaceRequest('notices', { slug, ...(notice ? { op: 'read', target: notice.id } : { op: 'readAll' }) })
      window.dispatchEvent(new Event('orbit:notices'))
    } catch {
      fail(true)
    } finally {
      save(false)
    }
  }
  const items = feed?.notices.filter((n) => !onlyUnread || !n.read).slice(0, 8)
  const title = zh ? '通知' : 'Notifications'
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        show(next)
        if (next) void load()
      }}
    >
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" className="relative" aria-label={title + (feed?.unread ? ' ' + feed.unread : '')}>
          <Bell />
          {!!feed?.unread && (
            <span className="absolute right-0 top-0 grid min-w-4 place-content-center rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground">
              {feed.unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-1.5rem)] gap-0 overflow-hidden p-0">
        <div className="flex items-center justify-between px-4 pt-3">
          <strong>{title}</strong>
          <Button size="sm" variant="ghost" disabled={!feed?.unread || busy} onClick={() => void read()}>
            <Check />
            {zh ? '全部已读' : 'Mark all read'}
          </Button>
        </div>
        <div className="flex gap-4 border-b px-4 pt-2">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              aria-pressed={onlyUnread === value}
              onClick={() => filter(value)}
              className="border-b-2 border-transparent pb-2 text-sm text-muted-foreground aria-pressed:border-primary aria-pressed:text-foreground"
            >
              {value ? (zh ? '未读' : 'Unread') : zh ? '全部' : 'All'}
            </button>
          ))}
        </div>
        <div className="max-h-[50vh] divide-y overflow-y-auto">
          {failed ? (
            <Button className="w-full" variant="ghost" data-inset-focus="" onClick={() => void load()}>
              {zh ? '加载失败，重试' : 'Failed to load. Retry'}
            </Button>
          ) : !items ? (
            <Loader2 className="mx-auto my-6 size-4 animate-spin" />
          ) : !items.length ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{zh ? '暂无通知' : 'No notifications'}</p>
          ) : (
            items.map((n) => {
              const project = view.projects.find((p) => p.id === n.projectId)
              const url = project
                ? base + '/projects/' + project.id + (n.category === 'deployments' ? '/releases' : '')
                : base + (n.category === 'access' ? '/members' : '/activity')
              return (
                <div key={n.id} className="flex items-center gap-2 px-4 py-3 hover:bg-muted/50">
                  <Link
                    to={url}
                    replace={replaceDetail(path, url)}
                    className="min-w-0 flex-1"
                    onClick={() => {
                      show(false)
                      void read(n)
                    }}
                  >
                    <p className={cn('truncate text-sm', !n.read && 'font-semibold')}>
                      {n.actor} · {noticeActions[n.action]?.[zh ? 0 : 1] ?? n.action}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {n.project ?? view.current?.name} · {new Date(n.at).toLocaleString(i18n.language)}
                    </p>
                  </Link>
                  {!n.read && (
                    <button
                      disabled={busy}
                      aria-label={zh ? '标为已读' : 'Mark read'}
                      onClick={() => void read(n)}
                      className="grid size-7 place-items-center rounded-md hover:bg-muted"
                    >
                      <span className="size-2 rounded-full bg-primary" />
                    </button>
                  )}
                </div>
              )
            })
          )}
        </div>
        <Link
          className="border-t p-3 text-center text-sm hover:bg-muted focus-visible:-outline-offset-2"
          to={base + '/notices'}
          replace={replaceDetail(path, base + '/notices')}
          onClick={() => show(false)}
        >
          {zh ? '查看全部通知' : 'View all notifications'}
        </Link>
      </PopoverContent>
    </Popover>
  )
}
