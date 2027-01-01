/*
 * AWS-compatible clients for Orbit's local VPS services. The only transport is
 * the configured local store. There is no profile, STS or instance-role fallback.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { KMSClient } from '@aws-sdk/client-kms'
import { LambdaClient } from '@aws-sdk/client-lambda'
import { S3Client, GetObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3'
import { SSMClient, GetParameterCommand } from '@aws-sdk/client-ssm'
import { isSample, localStoreOrigin } from './place.ts'

/** Wire protocol region used by the local SDK. No cloud region is selected. */
export const HOME_REGION = 'us-east-1'
const TABLE_TRIES = 5

export function localServicesConfigured(): boolean {
  return !isSample && !!(process.env.AWS_ENDPOINT_URL && process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY)
}

export function localCredentials() {
  if (isSample) throw new Error('Sample data has no live storage.')
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY
  if (!accessKeyId || !secretAccessKey) throw new Error('Orbit VPS storage needs its local access key and secret.')
  return { accessKeyId, secretAccessKey }
}

type LocalClientConfig = {
  region: string
  endpoint: string
  credentials: ReturnType<typeof localCredentials>
  maxAttempts?: number
  forcePathStyle?: boolean
  requestHandler?: { requestTimeout: number }
}

const allowed = new Set<unknown>([DynamoDBClient, KMSClient, LambdaClient, S3Client, SSMClient])
const clients = new Map<unknown, unknown>()

/** One explicitly local client per service. Regions passed by legacy callers do not change its transport. */
export function client<T>(Kind: new (config: LocalClientConfig) => T, _region = HOME_REGION): T {
  if (isSample) throw new Error('Sample data has no live storage.')
  if (!allowed.has(Kind)) throw new Error('This service is not available on Orbit VPS.')
  const configured = clients.get(Kind) as T | undefined
  if (configured) return configured
  const instance = new Kind({
    endpoint: localStoreOrigin(),
    region: HOME_REGION,
    credentials: localCredentials(),
    ...(Kind === S3Client ? { forcePathStyle: true } : {}),
    ...(Kind === DynamoDBClient ? { maxAttempts: TABLE_TRIES } : {}),
    ...(Kind === LambdaClient ? { maxAttempts: 1, requestHandler: { requestTimeout: 14 * 60_000 } } : {}),
  })
  clients.set(Kind, instance)
  return instance
}

/** The router and local store share the VPS state namespace. No AWS account lookup is needed. */
export async function bucket(): Promise<string> {
  return process.env.ORBIT_BUCKET || 'orbit-artifacts-000000000000'
}

export async function getObject(key: string): Promise<string | null> {
  try {
    const out = await client(S3Client).send(new GetObjectCommand({ Bucket: await bucket(), Key: key }))
    return (await out.Body?.transformToString()) ?? null
  } catch (e) {
    const name = (e as { name?: string }).name
    if (name === 'NoSuchKey' || name === 'AccessDenied') return null
    throw e
  }
}

/** The object's bytes, or null if it isn't there. */
export async function getBytes(key: string): Promise<Buffer | null> {
  try {
    const out = await client(S3Client).send(new GetObjectCommand({ Bucket: await bucket(), Key: key }))
    const bytes = await out.Body?.transformToByteArray()
    return bytes ? Buffer.from(bytes) : null
  } catch (e) {
    const name = (e as { name?: string }).name
    if (name === 'NoSuchKey' || name === 'AccessDenied') return null
    throw e
  }
}

/** Write an object to the local VPS store. */
export async function putObject(key: string, body: string | Buffer, contentType: string): Promise<void> {
  await client(S3Client).send(new PutObjectCommand({ Bucket: await bucket(), Key: key, Body: body, ContentType: contentType }))
}

export async function getJson<T>(key: string): Promise<T | null> {
  const text = await getObject(key)
  return text === null ? null : (JSON.parse(text) as T)
}

/** The objects under `prefix`, with their ETags, so callers can skip unchanged ones. */
export async function listObjects(prefix: string): Promise<{ key: string; etag: string }[]> {
  const objects: { key: string; etag: string }[] = []
  let token: string | undefined
  do {
    const out = await client(S3Client).send(new ListObjectsV2Command({ Bucket: await bucket(), Prefix: prefix, ContinuationToken: token }))
    for (const o of out.Contents ?? []) if (o.Key) objects.push({ key: o.Key, etag: o.ETag ?? '' })
    token = out.IsTruncated ? out.NextContinuationToken : undefined
  } while (token)
  return objects
}

export async function listKeys(prefix: string): Promise<string[]> {
  return (await listObjects(prefix)).map((o) => o.key)
}

/** A SecureString from SSM. Kept in memory only; never logged. */
export async function secret(name: string): Promise<string> {
  const out = await client(SSMClient).send(new GetParameterCommand({ Name: name, WithDecryption: true }))
  const value = out.Parameter?.Value
  if (!value) throw new Error(`${name} is empty`)
  return value
}

/** A plain parameter from SSM (nothing secret), or null if it isn't there. */
export async function parameter(name: string): Promise<string | null> {
  if (!localServicesConfigured()) return null
  try {
    const out = await client(SSMClient).send(new GetParameterCommand({ Name: name }))
    return out.Parameter?.Value ?? null
  } catch (e) {
    if ((e as { name?: string }).name === 'ParameterNotFound') return null
    throw e
  }
}

/**
 * Work that goes on after the answer has gone out, such as a stale value's
 * refresh. On orbit it goes to the runtime's `waitUntil` (crates/runtime/src/shim.mjs),
 * so the invocation stays open and the router keeps the worker until the work
 * settles, the way Vercel keeps a function running for `waitUntil`. Without
 * that, the router retires an idle worker about 15 ms after its last answer.
 * The work's ClickHouse queries were cut off then. Its new connections went out
 * under the retired worker and the router refused them ("unknown worker, bad
 * token, or not allowed": 101 times on Nov 22). The work itself waited, frozen,
 * for the environment's next request. In dev and tests the work just runs. A
 * failure is logged, since nobody waits for the work.
 */
export function behind(work: Promise<unknown>): void {
  const settled = work.then(
    () => {},
    (e: unknown) => console.warn(`background work failed: ${e instanceof Error ? e.message : String(e)}`),
  )
  const waitUntil = (globalThis as Record<symbol, unknown>)[Symbol.for('orbit.waitUntil')]
  if (typeof waitUntil === 'function') (waitUntil as (p: Promise<unknown>) => void)(settled)
}

/**
 * Memoize an async value, stale-while-revalidate. For `freshMs` it's served as
 * is. After that it's still served at once, while one refresh runs in the
 * background, until it's `staleMs` old; then callers wait for a new one.
 * Concurrent callers share one fetch, and a failed refresh keeps the last value.
 *
 * The background refresh goes to `behind`, so on orbit the worker is kept
 * until it's done. Each Lambda environment still has a value of its own age,
 * though, and a person's next request may land on another one. What a person
 * is waiting to see change (a deployment's status) must therefore never be
 * served stale: give it `staleMs` equal to `freshMs`, and callers wait for a
 * re-read once it's that old.
 */
export function cached<T>(freshMs: number, load: () => Promise<T>, staleMs = Infinity): (() => Promise<T>) & { clear: () => void } {
  let good: { at: number; value: T } | null = null
  let inflight: Promise<T> | null = null
  let generation = 0
  const refresh = () => {
    const mine = generation
    inflight ??= load()
      .then((value) => {
        // A load that began before `clear` may have read what the change replaced: don't keep it.
        if (mine === generation) good = { at: Date.now(), value }
        return value
      })
      .finally(() => {
        inflight = null
      })
    return inflight
  }
  const get = () => {
    const age = good ? Date.now() - good.at : Infinity
    if (good && age <= freshMs) return Promise.resolve(good.value)
    if (good && age <= staleMs) {
      behind(refresh())
      return Promise.resolve(good.value)
    }
    // Too old to serve: wait for a new one, and only if that fails fall back on the last.
    const last = good
    return refresh().catch((e) => {
      if (last) return last.value
      throw e
    })
  }
  /** Forget the value, after a change this server made: the next call waits for a fresh one. */
  const clear = () => {
    generation += 1
    good = null
    inflight = null
  }
  return Object.assign(get, { clear })
}

/** Keys `cachedBy` keeps at most: some come from requests, so the oldest goes first past this. */
const MAX_CACHED_KEYS = 2_000

/** `cached`, one value per key. */
export function cachedBy<K, T>(freshMs: number, load: (key: K) => Promise<T>, staleMs = Infinity): ((key: K) => Promise<T>) & { clear: () => void } {
  const map = new Map<K, () => Promise<T>>()
  const get = (key: K) => {
    let f = map.get(key)
    if (!f) {
      f = cached(freshMs, () => load(key), staleMs)
      if (map.size >= MAX_CACHED_KEYS) map.delete(map.keys().next().value as K)
      map.set(key, f)
    }
    return f()
  }
  return Object.assign(get, { clear: () => map.clear() })
}
