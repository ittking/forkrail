import { noticeActions } from '#/lib/space-notice-labels'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import type { Notice, NoticeCategory, NoticeFeed, NoticeFilters } from '#/server/space-notices'
import { spaceRequest, type SpaceProject, type SpaceView } from '#/lib/spaces'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Label } from './ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
import { Switch } from './ui/switch'

const categories: Record<NoticeCategory, [string, string]> = {
  projects: ['应用与配置', 'Apps and configuration'],
  deployments: ['部署', 'Deployments'],
  access: ['成员与权限', 'Members and access'],
  automation: ['自动化', 'Automation'],
}
const errors: Record<string, [string, string]> = {
  forbidden: ['你已经无法访问此工作空间。', 'You no longer have access to this workspace.'],
  not_found: ['找不到该通知或应用。', 'The notice or app could not be found.'],
  invalid_request: ['此操作无效。', 'This action is invalid.'],
  conflict: ['数据已变更，请刷新后重试。', 'The data changed. Refresh and try again.'],
  unavailable: ['暂时无法读取或更新通知。', 'Notices are temporarily unavailable.'],
}
type Change = 'filter' | 'category' | 'read' | 'unread' | 'archive' | 'restore'

function Filter({
  id,
  label,
  value,
  pairs,
  disabled,
  onChange,
}: {
  id: string
  label: string
  value: string
  pairs: { value: string; label: string }[]
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {pairs.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function SpaceNotices({ view, project }: { view: SpaceView; project?: SpaceProject }) {
  const { i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const locale = lang.startsWith('zh') ? 0 : 1
  const text = (zh: string, en: string) => (locale ? en : zh)
  const errorText = (error: unknown) => {
    const code = error instanceof Error ? error.message : ''
    return (Object.hasOwn(errors, code) ? errors[code] : errors.unavailable)[locale]
  }
  const formId = useId()
  const slug = view.current?.slug
  const projectId = project?.id
  const key = JSON.stringify([slug, projectId])
  const [revision, refresh] = useState(0)
  const [load, setLoad] = useState<{ key: string; feed?: NoticeFeed; error?: string }>()
  const [saving, setSaving] = useState(false)
  const working = useRef(false)
  const matching = load?.key === key ? load : undefined
  const feed = matching?.feed
  useEffect(() => {
    if (!slug) return
    let active = true
    void spaceRequest<NoticeFeed>('notices', { slug, op: 'list', ...(projectId ? { id: projectId } : {}) })
      .then((feed) => {
        if (active) setLoad({ key, feed })
      })
      .catch((error) => {
        if (active) setLoad({ key, error: error instanceof Error ? error.message : 'unavailable' })
      })
    return () => {
      active = false
    }
  }, [slug, projectId, key, revision])

  useEffect(()=>{
    const update=()=>refresh(n=>n+1)
    window.addEventListener('orbit:notices',update)
    return ()=>window.removeEventListener('orbit:notices',update)
  },[])
  if (!slug) return null
  async function change(op: Change, data: Record<string, unknown>) {
    if (!slug || working.current) return
    working.current = true
    setSaving(true)
    try {
      await spaceRequest('notices', { ...data, slug, op, ...(projectId ? { id: projectId } : {}) })
      window.dispatchEvent(new Event('orbit:notices'))
      const next = await spaceRequest<NoticeFeed>('notices', { slug, op: 'list', ...(projectId ? { id: projectId } : {}) })
      setLoad((previous) => (previous?.key === key ? { key, feed: next } : previous))
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      working.current = false
      setSaving(false)
    }
  }
  const setFilter = (field: keyof NoticeFilters, value: string) => void change('filter', { [field]: value })
  function rowButtons(notice: Notice) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={saving} onClick={() => void change(notice.read ? 'unread' : 'read', { target: notice.id })}>
          {notice.read ? text('标为未读', 'Mark unread') : text('标为已读', 'Mark read')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={saving}
          onClick={() => void change(notice.archived ? 'restore' : 'archive', { target: notice.id })}
        >
          {notice.archived ? text('取消归档', 'Restore') : text('归档', 'Archive')}
        </Button>
      </div>
    )
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="display text-3xl">{text('通知', 'Notifications')}</h1>
          <p className="text-sm text-muted-foreground">
            {project ? project.name + ' · ' : ''}
            {text('显示最近 30 天内最多 100 条工作空间动态。', 'Shows up to 100 workspace changes from the last 30 days.')}
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={saving} onClick={() => refresh((n) => n + 1)}>
          {text('刷新', 'Refresh')}
        </Button>
      </header>

      {matching?.error && (
        <p role="alert" className="rounded-lg border p-3 text-sm">
          {errorText(new Error(matching.error))}
        </p>
      )}
      {!matching && (
        <p role="status" className="text-sm text-muted-foreground">
          {text('正在加载通知…', 'Loading notices…')}
        </p>
      )}
      {feed && (
        <>
          {feed.sample && (
            <p className="rounded-lg border p-3 text-sm text-muted-foreground">
              <Badge variant="secondary" className="me-2">
                {text('预览', 'Preview')}
              </Badge>
              {text('显示此本地预览中的活动和偏好。', 'Shows activity and preferences in this local preview.')}
            </p>
          )}
          <div className="flex flex-wrap items-end gap-3">
            {!project && (
              <Filter
                id={formId + '-project'}
                label={text('应用', 'App')}
                value={feed.filters.project}
                disabled={saving}
                onChange={(value) => setFilter('project', value)}
                pairs={[
                  { value: 'all', label: text('全部应用和工作空间', 'All apps and workspace') },
                  { value: 'workspace', label: text('仅工作空间', 'Workspace only') },
                  ...view.projects.map((p) => ({ value: p.id, label: p.name })),
                ]}
              />
            )}
            <Filter
              id={formId + '-status'}
              label={text('状态', 'Status')}
              value={feed.filters.status}
              disabled={saving}
              onChange={(value) => setFilter('status', value)}
              pairs={[
                { value: 'inbox', label: text('收件箱', 'Inbox') },
                { value: 'unread', label: text('未读', 'Unread') },
                { value: 'archived', label: text('已归档', 'Archived') },
              ]}
            />
            <Filter
              id={formId + '-category'}
              label={text('分类', 'Category')}
              value={feed.filters.category}
              disabled={saving}
              onChange={(value) => setFilter('category', value)}
              pairs={[
                { value: 'all', label: text('全部分类', 'All categories') },
                ...Object.entries(categories).map(([value, labels]) => ({ value, label: labels[locale] })),
              ]}
            />
            <p className="pb-2 text-sm text-muted-foreground" role="status">
              {text(`${feed.unread} 条未读`, `${feed.unread} unread`)}
            </p>
          </div>

          <fieldset className="space-y-2 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{text('通知偏好', 'Notification preferences')}</legend>
            <p className="text-sm text-muted-foreground">
              {text('开关仅影响你在此工作空间看到的站内通知。', 'These switches only affect the in-app notices you see in this workspace.')}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {(Object.keys(categories) as NoticeCategory[]).map((category) => (
                <div key={category} className="flex items-center gap-3">
                  <Switch
                    id={formId + '-' + category}
                    size="sm"
                    checked={feed.enabled[category]}
                    disabled={saving}
                    onCheckedChange={(enabled) => void change('category', { category, enabled })}
                  />
                  <Label htmlFor={formId + '-' + category}>{categories[category][locale]}</Label>
                </div>
              ))}
            </div>
          </fieldset>

          {feed.notices.length ? (
            <ul className="divide-y rounded-xl border">
              {feed.notices.map((notice) => (
                <li key={notice.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                  <div className="min-w-0 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      {!notice.read && <Badge variant="secondary">{text('未读', 'Unread')}</Badge>}
                      <span className="break-all font-medium">{notice.actor}</span>
                      <span>{noticeActions[notice.action]?.[locale] ?? text('更新了工作空间', 'Updated the workspace')}</span>
                      {notice.project && <span className="break-all font-medium">{notice.project}</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {categories[notice.category][locale]} ·{' '}
                      <time dateTime={new Date(notice.at).toISOString()}>{new Date(notice.at).toLocaleString(lang)}</time>
                    </p>
                  </div>
                  {rowButtons(notice)}
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border p-4 text-sm text-muted-foreground">
              {text('没有符合筛选条件的通知。', 'No notices match these filters.')}
            </p>
          )}
        </>
      )}
    </section>
  )
}
