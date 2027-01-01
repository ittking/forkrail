import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'

/**
 * Whether `/` shows the public landing page: the request is on the site's own
 * host (server/site.ts). Everywhere else `/` is the dashboard, as before.
 */
const requestSite = createServerFn({ method: 'GET' }).handler(async () => {
  const site = await import('../server/site.ts')
  const request = getRequest()
  const host = site.requestHost(request)
  return { landing: site.isPublicHost(host) }
})

export function siteView() {
  if (typeof document === 'undefined') return requestSite()
  return Promise.resolve({ landing: document.documentElement.dataset.orbitSite === 'public' })
}
