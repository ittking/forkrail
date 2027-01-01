import { createFileRoute } from '@tanstack/react-router'
import { releaseAsset } from '#/site/links'

/**
 * `curl -fsSL https://orbit.oopc.cc/server | sudo sh`: puts orbit on a server of one's own, from
 * the newest release on GitHub. A redirect like `/install` (routes/install.ts), and a site page too
 * (server/site.ts).
 */
export const SERVER_INSTALL_SCRIPT = releaseAsset('server-install.sh')

const handle = () => new Response(null, { status: 302, headers: { location: SERVER_INSTALL_SCRIPT, 'cache-control': 'public, max-age=300' } })

export const Route = createFileRoute('/server')({
  server: { handlers: { GET: handle } },
})
