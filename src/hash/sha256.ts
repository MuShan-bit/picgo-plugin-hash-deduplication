import crypto from 'node:crypto'
import { UnsupportedImageInputError } from '../utils/errors'

const SHA256_REGEX = /^[0-9a-f]{64}$/i
const DATA_URI_BASE64_REGEX = /^data:[^;]+;base64,/i

/**
 * Calculates the lowercase hex SHA-256 digest directly from raw image binary bytes.
 * Never depends on filename, timestamp, file size metadata, or filesystem location.
 */
export function calculateSha256(data: Buffer | Uint8Array): string {
  if (!(data instanceof Uint8Array)) {
    throw new UnsupportedImageInputError('Expected binary image data (Buffer or Uint8Array) for SHA-256 hashing.')
  }
  return crypto.createHash('sha256').update(data).digest('hex')
}

/**
 * Calculates the Git blob SHA-1 object ID (`sha1("blob " + byteLength + "\0" + content)`).
 * Allows verifying whether an existing remote file on GitHub has identical binary content
 * using only GitHub metadata (`sha` and `size`) without downloading the remote image.
 */
export function calculateGitBlobSha1(data: Buffer | Uint8Array): string {
  if (!(data instanceof Uint8Array)) {
    throw new UnsupportedImageInputError('Expected binary image data (Buffer or Uint8Array) for Git blob hashing.')
  }
  const header = Buffer.from(`blob ${data.byteLength}\0`, 'utf8')
  return crypto.createHash('sha1').update(header).update(data).digest('hex')
}

export function isValidSha256(hash: string): boolean {
  return typeof hash === 'string' && SHA256_REGEX.test(hash)
}

export interface ImageBinaryInput {
  buffer?: Buffer | Uint8Array
  base64Image?: string
  fileName?: string
}

/**
 * Extracts raw binary bytes from a PicGo image info item without modifying the image payload.
 */
export function extractImageBuffer(item: ImageBinaryInput): Buffer {
  if (!item || typeof item !== 'object') {
    throw new UnsupportedImageInputError('Image input item is missing or invalid.')
  }

  let buffer: Buffer | undefined

  if (Buffer.isBuffer(item.buffer)) {
    buffer = item.buffer
  } else if (item.buffer instanceof Uint8Array) {
    buffer = Buffer.from(item.buffer.buffer, item.buffer.byteOffset, item.buffer.byteLength)
  } else if (typeof item.base64Image === 'string' && item.base64Image.trim().length > 0) {
    const cleaned = item.base64Image.trim().replace(DATA_URI_BASE64_REGEX, '')
    buffer = Buffer.from(cleaned, 'base64')
  }

  if (!buffer) {
    throw new UnsupportedImageInputError(
      `Unsupported image input${item.fileName ? ` for "${item.fileName}"` : ''}: missing binary buffer or base64 image payload.`,
      { fileName: item.fileName }
    )
  }

  if (buffer.byteLength === 0) {
    throw new UnsupportedImageInputError(
      `Unsupported image input${item.fileName ? ` for "${item.fileName}"` : ''}: image binary data is empty (0 bytes).`,
      { fileName: item.fileName }
    )
  }

  return buffer
}
