import { buildsUnavailable } from './place.ts'
import { randomUUID } from 'node:crypto'
import type { TransactWriteItem } from '@aws-sdk/client-dynamodb'
import type { SpaceView } from '../lib/spaces.ts'
import { get, put, check, remove, partition, update, transact, write } from './web-table.ts'
import { patHead } from './space-pat-client.ts'
import { patArchive } from './space-pat-archive.ts'
import { patKey, readPat } from './space-pat.ts'
import { deploySpaceProject } from './space-deploy.ts'
import {
  gitGrant,
  gitConnectionKey,
  grantCheck,
  liveLink,
  matchesGitGrant,
  LiveGitError,
  checkGitTxn,
  liveGitVersion,
  type LiveGitLink,
  type GitGrant,
} from './space-git-live.ts'
import { changed } from './space-activity.ts'

const queue = 'workspace-pat-polls'
const jobKey = (space: string, id: string) => ({
  pk: queue,
  sk: 'app#' + space + '#' + id,
})
const fail = (code: string): never => {
  throw new LiveGitError(code)
}
export function pollMinutes(input: unknown) {
  if (input === undefined) return 0
  if (!['number', 'string'].includes(typeof input) || !['0', '1', '5', '15', '30', '60'].includes(String(input)))
    return fail('invalid_request')
  return Number(input)
}

export async function savePatLink(
  space: string,
  slug: string,
  link: LiveGitLink,
  grant: GitGrant,
  checks: TransactWriteItem[],
  op: string,
  input: unknown,
  previous: LiveGitLink | null,
) {
  const id = grant.tokenId!
  const key = gitConnectionKey(space, link.projectId)
  const job = jobKey(space, link.projectId)
  const guard = previous ? liveGitVersion(previous.revision) : { condition: 'attribute_not_exists(#pk)' }
  const items = [...checks, grantCheck(grant)]
  if (!previous || op === 'disconnect')
    items.push(
      update(patKey(space, id), 'ADD #bindings :delta', {
        condition: 'attribute_exists(#pk)',
        values: { ':delta': previous ? -1 : 1 },
      }),
    )
  if (op === 'disconnect') items.push(remove(key, guard), remove(job))
  else {
    const interval = pollMinutes(input)
    const token = await readPat(space, id, link.repository)
    const head = await patHead(token, link.repository, link.repositoryId, link.branch)
    const lastSha =
      interval && previous?.interval && previous.branch === link.branch && previous.directory === link.directory
        ? (previous.lastSha ?? head)
        : head
    items.push(
      put({ ...key, ...link, tokenId: id, interval, lastSha }, guard),
      interval
        ? put({
            ...job,
            space,
            slug,
            uid: link.uid,
            project: link.projectId,
            revision: link.revision,
            due: Date.now() + interval * 60000,
          })
        : remove(job),
    )
  }
  await checkGitTxn(items)
  return { disconnected: op === 'disconnect' }
}

export async function runPatDeploy(view: SpaceView, projectId: string, revision: unknown, checks: TransactWriteItem[], auto = false) {
  const space = view.current!.id
  const project = view.projects.find((p) => p.id === projectId)
  const key = gitConnectionKey(space, projectId)
  const link = liveLink(await get(key), key)
  if (
    !project ||
    !link?.tokenId ||
    link.revision !== revision ||
    link.phase !== 'active' ||
    (auto && (!link.interval || link.uid !== view.user.id))
  )
    return fail('conflict')
  const grant = await gitGrant(space, link.repository)
  if (!grant || !matchesGitGrant(link, grant)) return fail('forbidden')
  const lease = randomUUID()
  const values = { ':rev': link.revision, ':lease': lease }
  const owned = { condition: '#revision = :rev AND #lease = :lease', values }
  const guards = [...checks, grantCheck(grant)]
  await checkGitTxn([
    ...guards,
    update(key, 'SET #lease = :lease, #until = :until', {
      condition: '#revision = :rev AND (attribute_not_exists(#until) OR #until < :now)',
      values: { ...values, ':until': Date.now() + 600000, ':now': Date.now() },
    }),
  ])
  try {
    const token = await readPat(space, link.tokenId, link.repository)
    const sha = await patHead(token, link.repository, link.repositoryId, link.branch)
    if (auto && sha === link.lastSha) return { unchanged: true }
    const archive = await patArchive(token, link.repository, link.repositoryId, sha, link.directory)
    await checkGitTxn([...guards, check(key, owned.condition, { values })])
    const result = await deploySpaceProject(project, view.user, archive)
    await transact([
      update(key, 'SET #lastSha = :sha', {
        ...owned,
        values: { ...values, ':sha': sha },
      }),
    ])
    if (auto) await changed(view, 'git', { op: 'deploy', id: projectId }, result)
    return result
  } finally {
    await write(update(key, 'REMOVE #lease, #until', owned)).catch(() => false)
  }
}

export async function pollPatJobs() {
  if (buildsUnavailable()) return
  const jobs = await partition(queue, 'app#')
  for (const job of jobs) {
    if (job.due > Date.now()) continue
    try {
      const key = jobKey(job.space, job.project)
      const link = liveLink(await get(gitConnectionKey(job.space, job.project)), gitConnectionKey(job.space, job.project))
      if (!link?.interval || link.revision !== job.revision || link.uid !== job.uid) continue
      const due = Date.now() + pollMinutes(link.interval) * 60000
      if (
        !(await write(
          update(key, 'SET #due = :next', {
            condition: '#revision = :rev AND #due = :due',
            values: { ':rev': job.revision, ':due': job.due, ':next': due },
          }),
        ))
      )
        continue
      const { spaceView } = await import('./space-api.ts')
      const view = await spaceView(job.uid, job.slug)
      if (view.current?.id !== job.space) continue
      const { handleGit } = await import('./space-git.ts')
      await handleGit(view, { op: 'deploy', id: job.project, revision: job.revision }, true)
    } catch {
      console.warn('Orbit could not check a scheduled GitHub deployment')
    }
  }
}
