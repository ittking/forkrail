import { control, type ControlRequest, type ControlResult } from './control.ts'

/** The VPS control process must advertise this contract before any workspace Git mutation. */
export const nativeGitVersion = 1
export type WorkspaceGitGuard = {
  workspace_id: string
  workspace_slug: string
  project_name: string
  revision: string
  repository_id: number
  installation_id: number
}
export type ScopedGitCommand = Extract<ControlRequest, { action: 'git_connect' | 'git_disconnect' | 'git_push' }> & {
  workspace_guard: WorkspaceGitGuard
  require_branch_head?: true
}
export type NativeGit = {
  capable(actor: string): Promise<boolean>
  run(request: ScopedGitCommand, actor: string): Promise<ControlResult<unknown>>
}

/**
 * Version 1 must compare immutable identities before any change, bind the native link to the
 * workspace, exclude those links from the legacy webhook path, and require the live branch tip
 * for guarded pushes. An older controller ignores extra JSON fields, so it must never be called.
 */
export const nativeGit: NativeGit = {
  async capable(actor) {
    if (process.env.ORBIT_WORKSPACE_GIT !== '1' || process.env.ORBIT_DATA === 'sample') return false
    // Rust accepts ping; this read is intentionally outside the shared dashboard mutation union.
    const ping = { action: 'ping' } as unknown as ControlRequest
    const reply = await control<{ workspace_git?: number }>(ping, actor, 'dashboard', 'member')
    return reply.ok && reply.result?.workspace_git === nativeGitVersion
  },
  async run(request, actor) {
    return control(request, actor, 'dashboard', 'member')
  },
}

export const gitActor = (uid: string) => 'workspace:' + uid
