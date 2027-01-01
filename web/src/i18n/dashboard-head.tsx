import { Asset, useMatches, useRouter, useTags } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { onServer } from '#/lib/place'
import { projectTitle } from '#/components/project-name'

const titles: Record<string, string> = {
  deployments: 'nav.deployments', infrastructure: 'nav.infrastructure', domains: 'nav.domains',
  logs: 'nav.logs', analytics: 'nav.analytics', 'environment-variables': 'nav.env', usage: 'nav.usage',
  settings: 'nav.settings', storage: 'nav.storage', observability: 'nav.observability',
  'storage/files/$store': 'shared.files', 'storage/databases/$db': 'shared.database',
  'storage/edge-config/$store': 'shared.edgeConfig',
  'observability/cache': 'nav.cache', 'observability/external-apis': 'shared.external',
  'observability/functions': onServer ? 'shared.app' : 'shared.functions',
  'observability/requests': 'shared.requests', 'observability/middleware': 'shared.middleware',
  'settings/agents': 'nav.agents', 'settings/backups': 'nav.backups', 'settings/deployments': 'nav.deployments',
  'settings/email': 'nav.email', 'settings/git': 'nav.git', 'settings/hosting': 'nav.hosting',
  'settings/integrations': 'nav.integrations', 'settings/members': 'nav.members', 'settings/spend': 'nav.spend',
  'settings/updates': 'nav.updates', 'settings/webhooks': 'nav.webhooks',
  cdn: 'nav.cdn', 'cdn/caches': 'nav.cache', 'cdn/redirects': 'nav.redirects', 'cdn/rules': 'nav.rules',
  'cdn/routing-order': 'nav.order',
}

// Render titles from route identifiers, never by translating parts of a user-provided name.
// Keep the router's other tags, including its CSP nonce, unchanged.
export function DashboardHead() {
  const tags = useTags()
  const router = useRouter()
  const matches = useMatches()
  const { t } = useTranslation()
  const leaf = matches[matches.length - 1]
  const id: string = leaf.routeId
  const route = id.replace(/^\/_app\/(projects\/\$project\/)?/, '').replace(/\/$/, '')
  const key = titles[route]
  const project = (leaf.params as { project?: string }).project
  let title: string | undefined
  if (key) {
    const parts = [t(key)]
    if (route.startsWith('observability/')) parts.push(t('nav.observability'))
    if (project) parts.push(projectTitle(matches, project))
    title = [...parts, 'forkrail'].join(' – ')
  } else if (route === 'new') title = t('create.newProjectPageTitle')
  else if (id === '/cli/login') title = t('create.cliPageTitle')
  else if (id === '/oauth/approve') title = t('create.oauthPageTitle')
  return (
    <>
      {tags.map((tag) => {
        const asset = tag.tag === 'title' && title ? { ...tag, children: title } : tag
        return <Asset {...asset} key={JSON.stringify(tag)} nonce={router.options.ssr?.nonce} />
      })}
    </>
  )
}
