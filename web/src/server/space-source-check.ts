import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type { GitFolders } from '../lib/data/types.ts'
import { folderMissing } from '../lib/git.ts'
import { control } from './control.ts'
import { nativeGit, gitActor } from './space-git-native.ts'
import { gitGrant, grantCheck, type GitGrant } from './space-git-live.ts'
import { patArchive } from './space-pat-archive.ts'
import { patHead } from './space-pat-client.ts'
import { readPat } from './space-pat.ts'
import { transact } from './web-table.ts'
import type { TransactWriteItem } from '@aws-sdk/client-dynamodb'

type Report = Omit<GitFolders, 'branch'> & { details: Record<string, { unsupported?: boolean; invalid?: boolean }> }
const cache = new Map<string, { expires: number; report: Report }>()
let active = 0
export function inspectZip(zip: Uint8Array): Promise<Report> {
  const binary =
    process.env.ORBIT_INSPECT_CLI || (process.env.ORBIT_LOCAL_CONSOLE === '1' ? resolve('../target/debug/orbit') : '/usr/local/bin/orbit')
  return new Promise((accept, reject) => {
    const fail = () => reject(Error('unavailable'))
    const child = execFile(
      binary,
      ['inspect-source-zip'],
      { timeout: 20000, maxBuffer: 2 * 1024 * 1024, env: { PATH: '/usr/bin:/bin', TMPDIR: process.env.TMPDIR } },
      (err, stdout) => {
        if (err) return fail()
        try {
          accept(JSON.parse(stdout))
        } catch {
          fail()
        }
      },
    )
    child.stdin?.on('error', fail)
    child.stdin?.end(zip)
  })
}
async function tokenFolders(space: string, grant: GitGrant, branch: string) {
  const token = await readPat(space, grant.tokenId!, grant.repository)
  const sha = await patHead(token, grant.repository, grant.repositoryId, branch)
  const key = [space, grant.revision, sha].join('/')
  const hit = cache.get(key)
  if (hit && hit.expires > Date.now()) return { report: hit.report, sha }
  if (active >= 4) throw Error('rate_limited')
  active++
  try {
    const report = await inspectZip(await patArchive(token, grant.repository, grant.repositoryId, sha, ''))
    if (cache.size >= 32) cache.delete(cache.keys().next().value!)
    cache.set(key, { report, expires: Date.now() + 600000 })
    return { report, sha }
  } finally {
    active--
  }
}
async function appFolders(uid: string, grant: GitGrant, branch: string) {
  const actor = gitActor(uid)
  if (!(await nativeGit.capable(actor))) throw Error('unavailable')
  const ids: [number, number] = [grant.repositoryId, grant.installationId]
  const reply = await control<{ workspace_repo: number[]; folders: GitFolders & { details?: Report['details']; sha?: string } }>(
    { action: 'git_folders', repo: grant.repository, branch, workspace_repo: ids },
    actor,
    'dashboard',
    'member',
  )
  if (!reply.ok || !ids.every((id, i) => id === reply.result.workspace_repo?.[i]) || reply.result.folders.branch !== branch)
    throw Error('unavailable')
  return { report: { ...reply.result.folders, details: reply.result.folders.details ?? {} }, sha: reply.result.folders.sha ?? '' }
}
export async function inspectSource(space: string, uid: string, repository: string, branch: string, guards: TransactWriteItem[]) {
  const grant = await gitGrant(space, repository)
  if (!grant) throw Error('forbidden')
  const checks = [...guards, grantCheck(grant)]
  await transact(checks)
  const { report, sha } = grant.tokenId ? await tokenFolders(space, grant, branch) : await appFolders(uid, grant, branch)
  await transact(checks)
  const scanId = createHash('sha256')
    .update(JSON.stringify([space, grant.revision, branch, sha, report]))
    .digest('hex')
  return { ...report, branch, scanId }
}
export function validateSource(report: Report & { scanId: string }, scanId: unknown, folder: string) {
  if (scanId !== report.scanId) throw Error('conflict')
  const detail = Object.hasOwn(report.details, folder) ? report.details[folder] : undefined
  if (folderMissing(folder, report) || detail?.invalid || detail?.unsupported) throw Error('invalid_request')
}
