import { legacyMonitor } from '#/lib/space-navigation'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { memberRole } from '#/lib/member-list'
import { SpaceConsole } from '#/components/space-console'

export const Route = createFileRoute('/w/$')({
  validateSearch: (search: Record<string, unknown>): { role?: ReturnType<typeof memberRole>; app?: string } => ({
    role: memberRole(search.role),
    app: typeof search.app === 'string' ? search.app : undefined,
  }),
  beforeLoad: ({ location }) => {
    const monitor = legacyMonitor(location.pathname)
    if (monitor) throw redirect(monitor)
    const home = location.pathname.match(/^\/w\/([^/]+)(?:\/(projects|domains|storage|releases))?\/?$/)
    if (home) throw redirect({ to: '/w/' + home[1] + (home[2] === 'domains' ? '/settings' : '/dashboard'), replace: true })
  },
  component: SpaceConsole,
})
