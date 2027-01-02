export const SPACE_AVATAR_MAX_BYTES = 96 * 1024
export const SPACE_AVATAR_MAX_DATA_URL = Math.ceil(SPACE_AVATAR_MAX_BYTES / 3) * 4 + 64
export const SPACE_AVATAR_MAX_SOURCE_BYTES = 10 * 1024 * 1024
export const SPACE_AVATAR_ACCEPT = 'image/png,image/jpeg,image/webp'

export type SpaceAvatarIssue = 'unsupported' | 'sourceTooLarge' | 'unreadable' | 'encodeFailed'

export class SpaceAvatarError extends Error {
  issue: SpaceAvatarIssue

  constructor(issue: SpaceAvatarIssue) {
    super(issue)
    this.issue = issue
  }
}

function base64Bytes(value: string): number {
  const body = value.slice(value.indexOf(',') + 1)
  const padding = body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0
  return Math.floor((body.length * 3) / 4) - padding
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new SpaceAvatarError('unreadable'))
    image.src = src
  })
}

export async function prepareSpaceAvatar(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new SpaceAvatarError('unsupported')
  if (file.size > SPACE_AVATAR_MAX_SOURCE_BYTES) throw new SpaceAvatarError('sourceTooLarge')

  const objectUrl = URL.createObjectURL(file)
  try {
    const image = await loadImage(objectUrl)
    const width = image.naturalWidth
    const height = image.naturalHeight
    const side = Math.min(width, height)
    if (!width || !height || !side) throw new SpaceAvatarError('unreadable')

    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new SpaceAvatarError('encodeFailed')
    const sourceX = (width - side) / 2
    const sourceY = (height - side) / 2
    const sizes = side < 128 ? [Math.max(32, side)] : [256, 192, 160, 128]
    const qualities = [0.86, 0.78, 0.7, 0.6]

    for (const size of sizes) {
      canvas.width = size
      canvas.height = size
      context.clearRect(0, 0, size, size)
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      context.drawImage(image, sourceX, sourceY, side, side, 0, 0, size, size)
      for (const quality of qualities) {
        const dataUrl = canvas.toDataURL('image/webp', quality)
        if (!/^data:image\/(?:webp|png|jpeg);base64,/.test(dataUrl)) throw new SpaceAvatarError('encodeFailed')
        if (base64Bytes(dataUrl) <= SPACE_AVATAR_MAX_BYTES) return dataUrl
      }
    }
    throw new SpaceAvatarError('encodeFailed')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}
