import { useSpaceShell } from '#/lib/space-shell-context'
import { useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select'
type Words = (zh: string, en: string) => string
const intervals = [0, 1, 5, 15, 30, 60] as const
export function intervalLabel(interval: number, t: Words) {
  if (!interval) return t('关闭', 'Off')
  if (interval === 1) return t('每分钟', 'Every minute')
  return t(`每 ${interval} 分钟`, `Every ${interval} minutes`)
}

export function PollInterval({ t, busy, initial = 0 }: { t: Words; busy: boolean; initial?: number }) {
  const paused = useSpaceShell()?.view?.buildsUnavailable
  const [interval, setPollingInterval] = useState(String(initial))
  return (
    <div className="grid gap-1 text-sm">
      <input type="hidden" name="interval" value={interval} />
      <label htmlFor="source-polling">{t('自动部署检查间隔', 'Automatic deployment checks')}</label>
      <Select value={interval} onValueChange={setPollingInterval} disabled={busy}>
        <SelectTrigger id="source-polling" className="w-full" aria-describedby="source-polling-hint">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {intervals.map((minutes) => (
            <SelectItem key={minutes} value={String(minutes)}>
              {intervalLabel(minutes, t)}
              {minutes === 5 ? t('（推荐）', ' (recommended)') : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id="source-polling-hint" className="text-xs text-muted-foreground">
        {paused
          ? t(
              '本地预览只保存检查间隔，不会定时访问 GitHub 或部署。',
              'Local preview saves this interval without polling GitHub or deploying.',
            )
          : t(
              'Token 连接不会收到 GitHub 的推送通知。开启后，Orbit 会定期检查生产分支，发现新提交就自动部署。间隔越短，更新越快，消耗的 GitHub API 配额也越多。',
              'Personal access token connections do not receive webhooks, so Orbit checks the production branch on a schedule and deploys only when it finds a new commit. Shorter intervals use more of your GitHub API rate limit.',
            )}
      </p>
    </div>
  )
}
