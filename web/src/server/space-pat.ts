import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { TransactWriteItem } from '@aws-sdk/client-dynamodb'
import { localCredentials } from './aws.ts'
import { get, partition, put, remove, transact, Cancelled } from './web-table.ts'
import { patCatalog, type PatRepo } from './space-pat-client.ts'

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
export async function readPat(space: string, id: string, _repository: string) {
  const row = await get(patKey(space, id))
  if (!row) throw Error('forbidden')
  return decrypt(space, id, row.secret)
}
function decrypt(space: string, id: string, secret: string) {
  const bytes = Buffer.from(secret, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', key(space, id), bytes.subarray(0, 12))
  cipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')
}
type Actor = { uid: string; owner: boolean }
function mayExpand(addedBy: string | undefined, actor: Actor) {
  return addedBy ? actor.uid === addedBy : actor.owner
}
type TokenRow = {
  id: string
  name: string
  login: string
  userId?: number
  updated: number
  addedBy?: string
  secret: string
  version: string
  bindings?: number
}
export async function publicTokens(space: string) {
  return (await partition(patKey(space, '').pk, 'token#')).map(({ id, name, login, updated }) => ({
    id,
    name,
    login,
    updated,
  }))
}
export type TokenSource = {
  id: string
  name: string
  login: string
  updated: number
  repos: PatRepo[]
  error?: 'forbidden' | 'unavailable'
}
export async function tokenSources(space: string): Promise<TokenSource[]> {
  const rows = await partition(patKey(space, '').pk, 'token#')
  return Promise.all(
    rows.map(async (row) => {
      const base = { id: String(row.id), name: String(row.name), login: String(row.login), updated: Number(row.updated) || 0 }
      try {
        const catalog = await patCatalog(decrypt(space, base.id, String(row.secret)))
        return { ...base, repos: catalog.repos }
      } catch (error) {
        const code = error instanceof Error && error.message === 'forbidden' ? 'forbidden' : 'unavailable'
        return { ...base, repos: [], error: code }
      }
    }),
  )
}
export async function tokenAction(space: string, data: Record<string, unknown>, guards: TransactWriteItem[], actor: Actor) {
  await transact(guards)
  const { op } = data
  if (data.id !== undefined && (typeof data.id !== 'string' || !/^[a-f0-9]{32}$/.test(data.id))) throw Error('invalid_request')
  const id = typeof data.id === 'string' ? data.id : randomUUID().replaceAll('-', '')
  const tk = patKey(space, id)
  const old = (data.id ? await get(tk) : null) as TokenRow | null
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
    const grants = (await partition(pk, 'repo#')).filter((grant) => grant.tokenId === id)
    return write([
      remove(tk, {
        condition: '#version = :v AND #bindings = :zero',
        values: { ':v': old.version, ':zero': 0 },
      }),
      ...grants.map((grant) => remove({ pk, sk: grant.sk })),
    ])
  }
  const token = data.token
  const name = data.name
  if (typeof token !== 'string' || token.length > 512) throw Error('invalid_request')
  const { login, userId, repos } = await patCatalog(token)
  if (op === 'tokenVerify') {
    await transact(guards)
    return { login, repos }
  }
  if (
    op !== 'tokenSave' ||
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 80
  )
    throw Error('invalid_request')
  if (old && !mayExpand(old.addedBy, actor)) throw Error('forbidden')
  if (old && Number(old.userId) !== userId) throw Error('conflict')
  if (old) {
    const grants = (await partition(pk, 'repo#')).filter((grant) => grant.tokenId === id)
    const accessible = new Set(repos.map((repo) => repo.repositoryId))
    if (grants.some((grant) => !accessible.has(Number(grant.repositoryId)))) throw Error('conflict')
  }
  const record = {
    ...tk,
    id,
    version: randomUUID(),
    userId,
    login,
    addedBy: actor.uid,
    name: name.trim(),
    secret: seal(space, id, token),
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
  ])
}
