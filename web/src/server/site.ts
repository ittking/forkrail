import { APPS_DOMAIN, SITE_ORIGIN } from '../site/links.ts'

/** Deployment origins must be HTTP(S) origins, with no credentials, paths or queries. */
function parseOrigin(raw: string | undefined, name: string): URL | undefined {
  if (!raw?.trim()) return undefined
  try {
    const url = new URL(raw.trim())
    if (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(url.hostname) &&
      !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash
    ) return url
  } catch { /* Report the setting, without logging its value. */ }
  throw new Error(`${name} must be an HTTP(S) origin`)
}

export function readSiteConfig(env: NodeJS.ProcessEnv) {
  const publicUrl = parseOrigin(env.ORBIT_PUBLIC_ORIGIN, 'ORBIT_PUBLIC_ORIGIN')
  const consoleUrl = parseOrigin(env.ORBIT_CONSOLE_ORIGIN, 'ORBIT_CONSOLE_ORIGIN')
  // Explicit configuration replaces the local/development host list.
  const legacyUrls = publicUrl ? [] : (env.DASHBOARD_PUBLIC_SITE ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry && entry !== '1' && entry !== 'true' && entry !== 'on')
    .map((host) => parseOrigin(`${/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) ? 'http' : 'https'}://${host}`, 'DASHBOARD_PUBLIC_SITE')!)
  const publicHosts = publicUrl ? [publicUrl.host] : legacyUrls.map((url) => url.host)
  const appsDomain = env.ORBIT_APPS_DOMAIN?.trim().toLowerCase() || APPS_DOMAIN
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(appsDomain)) {
    throw new Error('ORBIT_APPS_DOMAIN must be a DNS name')
  }
  if (consoleUrl && publicHosts.includes(consoleUrl.host)) {
    throw new Error('The public and console origins must use different hosts')
  }
  if ([publicUrl, consoleUrl].some((url) => url && (url.hostname === appsDomain || url.hostname.endsWith('.' + appsDomain)))) {
    throw new Error('The public and console origins must be outside ORBIT_APPS_DOMAIN')
  }
  return {
    publicOrigin: publicUrl?.origin ?? legacyUrls[0]?.origin ?? SITE_ORIGIN,
    publicHosts,
    publicSite: publicHosts.length > 0,
    consoleOrigin: consoleUrl?.origin,
    consoleHost: consoleUrl?.host,
    appsDomain,
  }
}

export const { publicOrigin, publicHosts, publicSite, consoleOrigin, consoleHost, appsDomain } = readSiteConfig(process.env)

export function requestHost(request: Request): string {
  return (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? new URL(request.url).host).toLowerCase()
}

export function isPublicHost(host: string): boolean {
  return publicHosts.includes(host.toLowerCase())
}

export function unsupportedDownload(pathname: string): boolean {
  return /^\/(?:install\.ps1|download\/mac)\/?$/.test(pathname)
}

/** Paths served by the public site. The root is also shared with the console. */
export function sitePage(pathname: string): boolean {
  return (
    pathname === '/sitemap.xml' ||
    pathname === '/robots.txt' ||
    pathname === '/llms.txt' ||
    pathname === '/.well-known/llms.txt' ||
    pathname === '/llms-full.txt' ||
    pathname === '/ai.txt' ||
    pathname === '/install' ||
    pathname === '/server' ||
    pathname === '/docs' ||
    pathname.startsWith('/docs/') ||
    pathname === '/frameworks' ||
    pathname.startsWith('/frameworks/') ||
    pathname === '/compare' ||
    pathname.startsWith('/compare/')
  )
}
