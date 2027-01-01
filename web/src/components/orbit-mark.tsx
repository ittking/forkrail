import { cn } from '#/lib/utils'
import mark from '../../brand/orbit-mark.json'

export const orbitColors = mark.colors

/** The Orbit mark follows the surrounding text, with an optional accent on the satellite. */
export function OrbitMark({ className, title, accent }: { className?: string; title?: string; accent?: string }) {
  return (
    <svg viewBox={mark.viewBox} className={cn('shrink-0', className)} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <path d={mark.orbit} fill="none" stroke="currentColor" strokeWidth={mark.strokeWidth} strokeLinecap="round" />
      <circle {...mark.satellite} fill={accent ?? 'currentColor'} />
    </svg>
  )
}
