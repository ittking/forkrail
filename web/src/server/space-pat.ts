import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { TransactWriteItem } from '@aws-sdk/client-dynamodb'
import { localCredentials } from './aws.ts'
import { check, get, partition, put, remove, transact, Cancelled } from './web-table.ts'
import { patCatalog } from './space-pat-client.ts'

export const patKey = (space: string, id: string) => ({
  pk: 'workspace-pat#' + space,
  sk: 'token#' + id,
})
const context = (space: string, id: string) => Buffer.from(JSON.stringify(['orbit/github-pat/v1', space, id]))
function key(space: string, id: string) {
  const secret = process.env.ORBIT_GITHUB_TOKEN_KEY || localCredentials().secretAccessKey
  return createHmac('sha256', secret).update(context(space, id)).digest()
}
function seal(space: string, id: string, token: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(space, id), iv)
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
export async function readPat(space: string, id: string, repository: string) {
  const row = await get(patKey(space, id))
  if (!row?.repositories.includes(repository)) throw Error('forbidden')
  return decrypt(space, id, row.secret)
}
function decrypt(space: string, id: string, secret: string) {
  const bytes = Buffer.from(secret, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key(space, id), bytes.subarray(0, 12))
  cipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')
}
type Actor = { uid: string; owner: boolean }
// A personal credential can reach repositories outside the workspace's existing grants.
function mayExpand(addedBy: string | undefined, actor: Actor) {
  return addedBy ? actor.uid === addedBy : actor.owner
}
export async function publicTokens(space: string, actor: Actor) {
  return (await partition(patKey(space, '').pk, 'token#')).map(({ id, name, login, repositories, updated, addedBy }) => ({
    canAdd: mayExpand(addedBy, actor),
    id,
    name,
    login,
    repositories,
    updated,
  }))
}
export async function tokenAction(space: string, data: Record<string, unknown>, guards: TransactWriteItem[], actor: Actor) {
  await transact(guards)
  const { op, repositoryIds } = data
  const adding = op === 'tokenCatalog' || op === 'tokenAdd'
  if (data.id !== undefined && (typeof data.id !== 'string' || !/^[a-f0-9]{32}$/.test(data.id))) throw Error('invalid_request')
  const id = typeof data.id === 'string' ? data.id : randomUUID().replaceAll('-', '')
  const tk = patKey(space, id)
  const old = data.id ? await get(tk) : null
  if (data.id && !old) throw Error('not_found')
  const pk = 'workspace-git-grants#' + space
  const version = old ? { condition: '#version = :v', values: { ':v': old.version } } : { condition: 'attribute_not_exists(#pk)' }
  const write = async (items: TransactWriteItem[]) => {
    try {
      await transact([...guards, ...items])
    } catch (e) {
      if (e instanceof Cancelled) throw Error('conflict')
      throw e
    }
    return {}
  }
  if (op === 'tokenRemove') {
    if (!old) throw Error('not_found')
    return write([
      remove(tk, {
        condition: '#version = :v AND #bindings = :zero',
        values: { ':v': old.version, ':zero': 0 },
      }),
      ...old.repositories.map((repo: string) =>
        remove({ pk, sk: 'repo#' + repo.toLowerCase() }, { condition: '#tokenId = :id', values: { ':id': id } }),
      ),
    ])
  }
  if (adding && (!old || !mayExpand(old.addedBy, actor))) throw Error('forbidden')
  const token = adding ? decrypt(space, id, old!.secret) : data.token
  const name = adding ? old!.name : data.name
  if (typeof token !== 'string' || token.length > 512) throw Error('invalid_request')
  const { login, userId, repos } = await patCatalog(token)
  if (adding && old!.userId !== userId) throw Error('conflict')
  if (op === 'tokenVerify' || op === 'tokenCatalog') {
    await transact(adding ? [...guards, check(tk, '#version = :v', { values: { ':v': old!.version } })] : guards)
    return { login, repos }
  }
  if (
    (op !== 'tokenSave' && op !== 'tokenAdd') ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 80 ||
    !Array.isArray(repositoryIds) ||
    !repositoryIds.length ||
    repositoryIds.length + (adding ? old!.repositories.length : 0) > 40
  )
    throw Error('invalid_request')
  const selected = repos.filter((r) => repositoryIds.includes(r.repositoryId))
  if (selected.length !== repositoryIds.length) throw Error('forbidden')
  if (adding && selected.some((r) => old!.repositoryIds.includes(r.repositoryId))) throw Error('conflict')
  const repositories = selected.map((r) => r.repository)
  if (
    old &&
    !adding &&
    (old.userId !== userId ||
      selected.length !== old.repositories.length ||
      selected.some((r) => !old.repositories.includes(r.repository) || !old.repositoryIds.includes(r.repositoryId)))
  )
    throw Error('conflict')
  const secret = adding ? old!.secret : seal(space, id, token)
  const record = {
    ...tk,
    id,
    version: randomUUID(),
    userId,
    login,
    addedBy: actor.uid,
    name: name.trim(),
    repositories: adding ? [...old!.repositories, ...repositories] : repositories,
    repositoryIds: adding ? [...old!.repositoryIds, ...repositoryIds] : repositoryIds,
    secret,
    updated: Date.now(),
    bindings: old?.bindings ?? 0,
  }
  return write([
    put(
      record,
      old
        ? {
            condition: '#version = :v AND #bindings = :n',
            values: { ':v': old.version, ':n': old.bindings },
          }
        : version,
    ),
    ...(old && !adding
      ? []
      : selected.map((r) =>
          put(
            {
              ...r,
              pk,
              sk: 'repo#' + r.repository.toLowerCase(),
              tokenId: id,
              installationId: 0,
              enabled: true,
              revision: randomUUID().replaceAll('-', ''),
            },
            { condition: 'attribute_not_exists(#pk)' },
          ),
        )),
  ])
}
