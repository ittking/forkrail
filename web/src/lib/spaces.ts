export type SpaceRole = 'owner' | 'admin' | 'developer' | 'viewer'
export type SpaceSummary = { id: string; slug: string; name: string; role: SpaceRole; domain: string | null; avatar: string | null }
export type SpaceUser = { id: string; email: string; name: string; admin: boolean }
export type SpaceMember = { id: string; email: string; name: string; role: SpaceRole; pending: boolean }
export type SpaceProject = { id: string; name: string; host: string; created: number; deleting?: boolean }
export type SpaceView = {
  user: SpaceUser
  spaces: SpaceSummary[]
  current: SpaceSummary | null
  members: SpaceMember[]
  projects: SpaceProject[]
  buildsUnavailable?: boolean
  canGrantRepositories?: boolean
  canCreate: boolean
  pendingDomain?: { domain: string; record: string; value: string }
  appsDomain: string
}

export async function spaceRequest<T = void>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch('/api/spaces', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ locale: document.documentElement.lang, ...data, action }),
  })
  const value = await response.json()
  if (response.status === 401 && location.pathname !== '/sign-in') location.replace('/sign-in?next=' + encodeURIComponent(location.pathname))
  if (!response.ok) throw new Error(value.error ?? 'unavailable')
  return value
}
