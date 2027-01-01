import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { spaceRequest, type SpaceView } from '#/lib/spaces'
import { Button } from './ui/button'

const events: Record<string, [string, string]> = {
  project: ['创建了应用', 'Created app'],
  deleteProject: ['删除了应用', 'Deleted app'],
  domain: ['更新了空间域名设置', 'Changed workspace domain settings'],
  verifyDomain: ['验证了空间域名', 'Verified workspace domain'],
  invite: ['邀请了成员', 'Invited a member'],
  role: ['更新了成员角色', 'Changed a role'],
  remove: ['移除了成员或邀请', 'Removed member or invitation'],
  leave: ['退出了空间', 'Left workspace'],
  rename: ['修改了空间名称', 'Renamed workspace'],
  releases: ['更新了部署', 'Changed a deployment'],
  upload: ['提交了部署', 'Submitted a deployment'],
  git: ['修改了 Git 配置', 'Changed Git settings'],
  config: ['更新了应用配置', 'Changed configuration'],
  storage: ['修改了存储', 'Changed storage'],
  network: ['修改了网络规则', 'Changed network rules'],
  hosts: ['更新了应用域名', 'Changed app domains'],
  automation: ['更新了自动化任务', 'Changed automation'],
}
type Event = { at: number; action: string; actor: string; project: string | null }
export function SpaceActivity({ view }: { view: SpaceView }) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const [rows, set] = useState<Event[]>()
  const [failed, error] = useState(false)
  const [tick, refresh] = useState(0)
  const slug = view.current!.slug
  useEffect(() => {
    let active = true
    void spaceRequest<Event[]>('activity', { slug })
      .then((data) => {
        if (active) {
          set(data)
          error(false)
        }
      })
      .catch(() => {
        if (active) {
          error(true)
          set(undefined)
        }
      })
    return () => {
      active = false
    }
  }, [slug, tick])
  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-semibold">{zh ? '操作日志' : 'Activity'}</h2>
        <Button variant="outline" onClick={() => refresh((v) => v + 1)}>
          {zh ? '刷新' : 'Refresh'}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{zh ? '显示最近 30 天内的 100 条变更。' : 'Up to 100 changes from the last 30 days.'}</p>
      <div className="divide-y rounded-xl bg-card px-5 shadow-card">
        {!rows?.length && (
          <p className="py-6 text-center text-sm">
            {failed ? (zh ? '暂时无法加载' : 'Could not load activity') : rows ? (zh ? '暂无空间动态' : 'No activity yet') : '…'}
          </p>
        )}
        {rows?.map((row, i) => (
          <div key={row.at + '-' + i} className="flex flex-wrap items-center gap-3 py-4 text-sm">
            <strong>{row.actor}</strong>
            <span>{events[row.action]?.[zh ? 0 : 1]}</span>
            {row.project && <code>{row.project}</code>}
            <time className="ml-auto text-xs text-muted-foreground">{new Date(row.at).toLocaleString(i18n.language)}</time>
          </div>
        ))}
      </div>
    </section>
  )
}
