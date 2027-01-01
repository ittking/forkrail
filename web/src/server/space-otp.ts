/** Workspace email sign-in codes. The caller supplies a normalized email and a trusted client IP. */
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'
import { localCredentials } from './aws.ts'
import { guesser } from './password.ts'
import { isSample } from './place.ts'
import { Cancelled, get, put, transact, ttl, update, write, type Item, type Key, type Write } from './web-table.ts'

const CODE_MS = 10 * 60_000
const RESEND_MS = 60_000
const WINDOW_MS = 60 * 60_000
const EMAIL_LIMIT = 5
const IP_LIMIT = 20
const MAX_ATTEMPTS = 5
const WRITE_TRIES = 8

// A six-digit code needs a secret outside the table to protect against offline guessing.
// VPS workers share the local store credential. A sample process has no live credentials.
const sampleSecret = isSample ? randomBytes(32) : null

function fingerprints() {
  const secret = sampleSecret ?? localCredentials().secretAccessKey
  const key = createHmac('sha256', secret).update('orbit/space-otp/v1').digest()
  return (kind: string, ...parts: string[]) =>
    createHmac('sha256', key)
      .update(JSON.stringify([kind, ...parts]))
      .digest('hex')
}

type Fingerprint = ReturnType<typeof fingerprints>
type Send = { at: number; digest: string }

const emailRow = (fingerprint: Fingerprint, email: string): Key => ({ pk: `space-otp#${fingerprint('email', email)}`, sk: 'email' })
const ipRow = (fingerprint: Fingerprint, ip: string): Key => ({ pk: `space-otp#${fingerprint('ip', network(ip))}`, sk: 'ip' })

function network(ip: string): string {
  const address = ip.trim()
  if (isIP(address) === 4) return address
  if (isIP(address) !== 6) return '-'
  const canonical = new URL(`http://[${address.split('%')[0]}]/`).hostname.slice(1, -1)
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical)
  if (!mapped) return guesser(canonical)
  const hi = Number.parseInt(mapped[1], 16)
  const lo = Number.parseInt(mapped[2], 16)
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.')
}

function unchanged(row: Item | null): Write {
  return row ? { condition: '#version = :version', values: { ':version': row.version } } : { condition: 'attribute_not_exists(#pk)' }
}

function unlocked(row: Item | null, now: number): boolean {
  return !row || row.expires <= now || row.attempts < MAX_ATTEMPTS
}

function matches(stored: string, candidate: string): boolean {
  const a = Buffer.from(stored, 'hex')
  const b = Buffer.from(candidate, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function issueCode(email: string, ip: string): Promise<string> {
  const fingerprint = fingerprints()
  const emailKey = emailRow(fingerprint, email)
  const ipKey = ipRow(fingerprint, ip)
  for (let retry = 0; retry < WRITE_TRIES; retry++) {
    const [current, source] = await Promise.all([get(emailKey), get(ipKey)])
    const now = Date.now()
    const sends: Send[] = (current?.sends ?? []).filter((send: Send) => send.at > now - WINDOW_MS)
    const requests: number[] = (source?.requests ?? []).filter((at: number) => at > now - WINDOW_MS)
    if (!unlocked(current, now) || sends.length >= EMAIL_LIMIT || requests.length >= IP_LIMIT || (sends.at(-1)?.at ?? -Infinity) > now - RESEND_MS) {
      throw new Error('rate_limited')
    }

    let code: string
    let digest: string
    do {
      code = String(randomInt(1_000_000)).padStart(6, '0')
      digest = fingerprint('code', email, code)
    } while (sends.some((send) => send.digest === digest))

    const sameEmail = unchanged(current)
    // Failed guesses can lock this row without changing its issuance version.
    if (current) {
      sameEmail.condition += ' AND (#expires <= :now OR #attempts < :limit)'
      sameEmail.values = { ...sameEmail.values, ':now': now, ':limit': MAX_ATTEMPTS }
    }

    try {
      await transact([
        put(
          {
            ...emailKey,
            version: randomUUID(),
            digest,
            expires: now + CODE_MS,
            attempts: 0,
            sends: [...sends, { at: now, digest }],
            ttl: ttl(now + WINDOW_MS),
          },
          sameEmail,
        ),
        put(
          {
            ...ipKey,
            version: randomUUID(),
            requests: [...requests, now],
            ttl: ttl(now + WINDOW_MS),
          },
          unchanged(source),
        ),
      ])
      return code
    } catch (error) {
      if (!(error instanceof Cancelled) || !error.reasons.some((reason) => reason === 'ConditionalCheckFailed' || reason === 'TransactionConflict'))
        throw error
      // Re-read both quotas after a competing write. Stagger retries on busy networks.
      if (retry + 1 < WRITE_TRIES) await new Promise((resolve) => setTimeout(resolve, randomInt(5, 25)))
    }
  }
  throw new Error('rate_limited')
}

export async function consumeCode(email: string, code: string): Promise<void> {
  if (code.length !== 6 || !/^[0-9]{6}$/.test(code)) throw new Error('invalid_code')
  const fingerprint = fingerprints()
  const key = emailRow(fingerprint, email)
  const row = await get(key)
  const now = Date.now()
  if (typeof row?.digest !== 'string' || row.expires <= now || row.attempts >= MAX_ATTEMPTS) {
    throw new Error('invalid_code')
  }

  const correct = matches(row.digest, fingerprint('code', email, code))
  const values = { ':version': row.version, ':now': now, ':limit': MAX_ATTEMPTS }
  // One conditional write either counts a guess or consumes this exact issuance.
  const changed = await write(
    update(key, correct ? 'REMOVE #digest' : 'ADD #attempts :one', {
      condition: '#version = :version AND attribute_exists(#digest) AND #expires > :now AND #attempts < :limit',
      values: correct ? values : { ...values, ':one': 1 },
    }),
  )
  if (!correct || !changed) throw new Error('invalid_code')
}

export async function revokeCode(email: string, code: string): Promise<void> {
  if (code.length !== 6 || !/^[0-9]{6}$/.test(code)) return
  const fingerprint = fingerprints()
  const key = emailRow(fingerprint, email)
  const row = await get(key)
  if (typeof row?.digest !== 'string' || !matches(row.digest, fingerprint('code', email, code))) return
  // Delivery failures can arrive after a resend. Keep both quotas and leave newer codes alone.
  await write(
    update(key, 'REMOVE #digest', {
      condition: '#version = :version AND attribute_exists(#digest)',
      values: { ':version': row.version },
    }),
  )
}
