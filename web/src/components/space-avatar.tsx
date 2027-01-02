import { Layers } from 'lucide-react'

import { cn } from '#/lib/utils'

export function SpaceAvatar({
  name,
  avatar,
  fallback = 'initial',
  className,
}: {
  name?: string | null
  avatar?: string | null
  fallback?: 'initial' | 'layers'
  className?: string
}) {
  const initial = name?.trim().slice(0, 1).toUpperCase()
  const showIcon = !initial || fallback === 'layers'
  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-xs font-semibold text-foreground',
        className,
      )}
      aria-hidden
    >
      {avatar ? (
        <img src={avatar} alt="" className="size-full object-cover" decoding="async" />
      ) : showIcon ? (
        <Layers className="size-4" />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  )
}
