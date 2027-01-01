/*
 * On a server of one's own: a project's disk that fills up, and the button that makes it larger. It
 * shows nothing while there's room. The notification and the email about it lead to the same button.
 */

import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import { HardDrive } from 'lucide-react'

import { useFunctionSave } from '#/components/function-save'
import { Button } from '#/components/ui/button'
import { q } from '#/lib/api'
import { diskSize } from '#/lib/backups'
import { useQuery } from '#/lib/react-query'
import { cn } from '#/lib/utils'

export function DiskNotice({ project, className }: { project: string; className?: string }) {
  const { t } = useTranslation()
  const { data } = useQuery(q.disk(project))
  const { save, saving } = useFunctionSave(project, undefined)
  const disk = data?.production
  if (!disk?.fills) return null
  const full = disk.fills === 'full'
  const { larger } = disk
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border px-5 py-3.5 text-sm', full ? 'border-error/25 bg-error-soft' : 'border-warning/30 bg-warning-soft', className)}>
      <div className="flex min-w-0 flex-1 basis-80 gap-3">
        <HardDrive className={cn('mt-0.5 size-4 shrink-0', full ? 'text-error' : 'text-warning')} />
        <p className="min-w-0">
          <span className="font-medium">{full ? t('metrics.diskFull') : t('metrics.diskNearlyFull')}</span>{' '}
          {full ? t('metrics.diskFullBody', { left: diskSize(disk.leftMb), total: disk.gb }) : t('metrics.diskNearlyFullBody', { left: diskSize(disk.leftMb), total: disk.gb })}
          {larger === null && ' ' + t('metrics.diskCannotGrow')}
        </p>
      </div>
      {larger === null ? (
        <Button size="sm" variant="outline" asChild>
          <Link to="/infrastructure">{t('metrics.diskSeeUsage')}</Link>
        </Button>
      ) : (
        <Button size="sm" disabled={saving !== null} onClick={() => void save('Disk', { diskGb: larger })}>
          {t('metrics.diskGrow', { size: larger })}
        </Button>
      )}
    </div>
  )
}
