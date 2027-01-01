/** The dashboard only manages Orbit VPS installations. */
import os from 'node:os'
import { isIP } from 'node:net'

export const isSample = process.env.ORBIT_DATA === 'sample'

// The local-console backend runs control and storage without the Linux build runner.
export const buildsUnavailable = () => process.env.ORBIT_LOCAL_CONSOLE === '1' && process.env.ORBIT_DATA !== 'sample'

/** The store and logs bind to Orbit's host-side private address. Local development can use loopback. */
export function isLocalServiceHost(host: string): boolean {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '')
  return name === '198.18.0.1' || name === 'localhost' || name === '::1' || (isIP(name) === 4 && name.startsWith('127.'))
}

export function localStoreOrigin(raw = process.env.AWS_ENDPOINT_URL): string {
  if (!raw) throw new Error('Orbit VPS storage is not configured. Set its local AWS_ENDPOINT_URL or run with ORBIT_DATA=sample.')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('AWS_ENDPOINT_URL must name the local Orbit VPS store.')
  }
  if (
    !['http:', 'https:'].includes(url.protocol) || !isLocalServiceHost(url.hostname) ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash
  ) throw new Error('AWS_ENDPOINT_URL must name the local Orbit VPS store.')
  // Do not resolve a name supplied in /etc/hosts or DNS for this service.
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1'
  return url.origin
}

const UPLOADS_PATH = '/_orbit/upload/'

/** A VPS upload ticket is a router path. Send it directly to the same host's store. */
export function uploadAddress(url: string): string {
  if (isSample) throw new Error('Sample data has no uploads.')
  if (!url.startsWith(UPLOADS_PATH)) throw new Error('Expected a local Orbit VPS upload ticket.')
  const origin = localStoreOrigin()
  const target = new URL(url, origin)
  if (target.origin !== origin || !target.pathname.startsWith(UPLOADS_PATH)) throw new Error('Invalid Orbit VPS upload ticket.')
  target.pathname = target.pathname.slice(UPLOADS_PATH.length - 1)
  return target.toString()
}

/** The server this dashboard runs on: its memory and processors. */
export const serverSize = () => ({ memoryMb: Math.floor(os.totalmem() / 2 ** 20), processors: os.availableParallelism() })
