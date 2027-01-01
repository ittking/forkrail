/** Default public addresses. The web server can select deployment-specific origins. */
export const SITE_ORIGIN = 'https://orbit.oopc.cc'
export const CONSOLE_ORIGIN = 'https://console.orbit.oopc.cc'
export const APPS_DOMAIN = 'apps.oopc.cc'
export const GITHUB_URL = 'https://github.com/ittking/orbit'

export const releaseAsset = (name: string) => `${GITHUB_URL}/releases/latest/download/${name}`
export const installCommand = (origin = SITE_ORIGIN) => `curl -fsSL ${origin}/install | sh`
export const serverInstallCommand = (origin = SITE_ORIGIN) => `curl -fsSL ${origin}/server | sudo sh`

/** The root loader carries the configured addresses into SSR and client navigation. */
export function siteOriginFrom(matches?: readonly { loaderData?: unknown }[]) {
  return (matches?.[0]?.loaderData as { publicOrigin?: string } | undefined)?.publicOrigin ?? SITE_ORIGIN
}

/** Keep the published installer paths while allowing a deployment's public origin. */
export function installerLinks(text: string, origin: string): string {
  return text.replaceAll(`${SITE_ORIGIN}/`, (match, index) =>
    /^(?:install|server)(?:[\s`"']|$)/.test(text.slice(index + match.length)) ? `${origin}/` : match)
}
