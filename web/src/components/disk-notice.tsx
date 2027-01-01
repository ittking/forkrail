/*
 * On a server of one's own: a project's disk that fills up, and the button that makes it larger. It
 * shows nothing while there's room. The notification and the email about it lead to the same button.
 */

import { Link } from '@tanstack/react-router'
import { HardDrive } from 'lucide-react'

import { useFunctionSave } from '#/components/function-save'
import { Button } from '#/components/ui/button'
import { q } from '#/lib/api'
import { fillingUp } from '#/lib/backups'
import { useQuery } from '#/lib/react-query'
import { cn } from '#/lib/utils'

export function DiskNotice({ project, className }: { project: string; className?: string }) {
  const { data } = useQuery(q.disk(project))
  const { save, saving } = useFunctionSave(project, undefined)
  const said = fillingUp(data?.production)
  if (!said) return null
  const larger = data!.production!.larger
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-2xl border px-5 py-3.5 text-sm', said.full ? 'border-error/25 bg-error-soft' : 'border-warning/30 bg-warning-soft', className)}>
      <div className="flex min-w-0 flex-1 basis-80 gap-3">
        <HardDrive className={cn('mt-0.5 size-4 shrink-0', said.full ? 'text-error' : 'text-warning')} />
        <p className="min-w-0">
          <span className="font-medium">{said.title}.</span> {said.body}
        </p>
      </div>
      {larger === null ? (
        <Button size="sm" variant="outline" asChild>
          <Link to="/usage">See what takes the room</Link>
        </Button>
      ) : (
        <Button size="sm" disabled={saving !== null} onClick={() => void save('Disk', { diskGb: larger })}>
          Make it {larger} GB
        </Button>
      )}
    </div>
  )
}
