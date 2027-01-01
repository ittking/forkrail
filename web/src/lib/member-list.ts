import type { SpaceMember, SpaceRole } from './spaces.ts'

export const memberRoles: SpaceRole[] = ['owner', 'admin', 'developer', 'viewer']
export function memberRole(value: unknown) {
  return memberRoles.find((role) => role === value)
}
export type MemberStatus = 'all' | 'active' | 'pending'
export function memberList(members: SpaceMember[], role: SpaceRole | undefined, status: MemberStatus, query: string) {
  const scope = members.filter((m) => !role || m.role === role)
  const pending = scope.filter((m) => m.pending).length
  const term = query.trim().toLowerCase()
  return {
    counts: { all: scope.length, active: scope.length - pending, pending },
    rows: scope.filter(
      (m) => (status === 'all' || m.pending === (status === 'pending')) && [m.name, m.email].some((v) => v.toLowerCase().includes(term)),
    ),
  }
}
