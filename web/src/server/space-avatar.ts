import { SPACE_AVATAR_MAX_BYTES } from '../lib/space-avatar.ts'

const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function matchesType(type: string, bytes: Buffer): boolean {
  if (type === 'image/png') return bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG)
  if (type === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
}

export function spaceAvatar(input: unknown): string | null {
  if (input === undefined || input === null || input === '') return null
  if (typeof input !== 'string') throw new Error('invalid_avatar')
  const match = DATA_URL.exec(input)
  if (!match || match[2].length % 4 !== 0) throw new Error('invalid_avatar')
  const bytes = Buffer.from(match[2], 'base64')
  if (!bytes.length || bytes.length > SPACE_AVATAR_MAX_BYTES || bytes.toString('base64') !== match[2]) {
    throw new Error('invalid_avatar')
  }
  if (!matchesType(match[1], bytes)) throw new Error('invalid_avatar')
  return input
}
