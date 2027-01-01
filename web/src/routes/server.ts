import { createFileRoute } from '@tanstack/react-router'

/**
 * `curl -fsSL https://forkrail.com/server | sudo sh`: puts forkrail on a server of one's own, from
 * the newest release on GitHub. A redirect like `/install` (routes/install.ts), and a site page too
 * (server/site.ts).
 */
export const SERVER_INSTALL_SCRIPT = 'https://github.com/forkrail/forkrail/releases/latest/download/server-install.sh'

const handle = () => new Response(null, { status: 302, headers: { location: SERVER_INSTALL_SCRIPT, 'cache-control': 'public, max-age=300' } })

export const Route = createFileRoute('/server')({
  server: { handlers: { GET: handle } },
})
