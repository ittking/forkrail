/*
 * Passwords as they're kept (scrypt, each with a salt of its own), and how many guesses anyone
 * gets: a protected deployment's (protection.ts) and people's on a server of one's own (accounts.ts).
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number }) => Promise<Buffer>
const SCRYPT = { N: 16_384, r: 8, p: 1 }

/** Passwords tried from one address (an IPv6 address's /64), at one door and in ten minutes. */
export const TRIES = 10
/** Wrong ones from every address together: many addresses don't make many guesses. High enough
 * that a few addresses can't shut the password out for everyone. */
export const TRIES_ALL = 1000
export const TRIES_WINDOW_MS = 10 * 60_000

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const hash = await scryptAsync(password, salt, 32, SCRYPT)
  return ['scrypt', SCRYPT.N, salt.toString('base64url'), hash.toString('base64url')].join('$')
}

export async function passwordMatches(password: string, stored: string) {
  const [kind, n, salt, hash] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const got = await scryptAsync(password, Buffer.from(salt, 'base64url'), 32, { ...SCRYPT, N: Number(n) })
  const want = Buffer.from(hash, 'base64url')
  return got.length === want.length && timingSafeEqual(got, want)
}

/** Who is guessing: an IPv4 address, or the /64 an IPv6 address is in (one machine is often handed a whole /64). */
export function guesser(ip: string | null) {
  const a = ip?.trim().toLowerCase()
  if (!a) return '-'
  if (!a.includes(':') || a.includes('.')) return a.slice(a.lastIndexOf(':') + 1)
  const [head, tail] = a.split('::')
  const h = head ? head.split(':') : []
  const t = tail ? tail.split(':') : []
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`
}
