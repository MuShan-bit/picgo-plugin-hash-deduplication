import path from 'node:path'

export interface DetectedImageMetadata {
  mimeType: string
  extension: string
}

const EXTENSION_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  apng: 'image/apng',
  jfif: 'image/jpeg'
}

function sanitizeExtension(ext?: string): string {
  if (!ext) {
    return ''
  }
  const normalized = ext.trim().replace(/^\.+/, '').toLowerCase()
  return normalized.replace(/[^a-z0-9]/g, '')
}

function detectFromMagicBytes(buffer: Buffer): DetectedImageMetadata | null {
  if (buffer.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return { mimeType: 'image/png', extension: 'png' }
    }
  }

  if (buffer.length >= 3) {
    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { mimeType: 'image/jpeg', extension: 'jpg' }
    }
  }

  if (buffer.length >= 6) {
    // GIF87a or GIF89a
    const header = buffer.subarray(0, 6).toString('ascii')
    if (header === 'GIF87a' || header === 'GIF89a') {
      return { mimeType: 'image/gif', extension: 'gif' }
    }
  }

  if (buffer.length >= 12) {
    // WebP: RIFF....WEBP
    if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return { mimeType: 'image/webp', extension: 'webp' }
    }

    // ISOBMFF (AVIF / HEIC / HEIF): ....ftyp<brand>
    if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
      const brand = buffer.subarray(8, 12).toString('ascii')
      if (brand === 'avif' || brand === 'avis') {
        return { mimeType: 'image/avif', extension: 'avif' }
      }
      if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'msf1') {
        return { mimeType: 'image/heic', extension: 'heic' }
      }
    }
  }

  if (buffer.length >= 4) {
    // TIFF: II*\0 or MM\0*
    if (
      (buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a)
    ) {
      return { mimeType: 'image/tiff', extension: 'tiff' }
    }

    // ICO: 00 00 01 00
    if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
      return { mimeType: 'image/x-icon', extension: 'ico' }
    }
  }

  if (buffer.length >= 2) {
    // BMP: BM
    if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
      return { mimeType: 'image/bmp', extension: 'bmp' }
    }
  }

  // SVG XML sniffing (check leading UTF-8 text snippet)
  const sample = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').trimStart()
  if (
    sample.startsWith('<svg') ||
    (sample.startsWith('<?xml') && sample.includes('<svg')) ||
    (sample.startsWith('<!--') && sample.includes('<svg'))
  ) {
    return { mimeType: 'image/svg+xml', extension: 'svg' }
  }

  return null
}

/**
 * Infers MIME type and clean lowercase extension (without dot) from binary magic bytes first,
 * falling back to PicGo's `extname` or `fileName`.
 */
export function detectImageMetadata(
  buffer: Buffer,
  extname?: string,
  fileName?: string
): DetectedImageMetadata {
  const fromExt = sanitizeExtension(extname || (fileName ? path.extname(fileName) : ''))
  const detected = detectFromMagicBytes(buffer)

  if (detected) {
    // Preserve user's `.jpeg` / `.tif` variant when it matches the detected MIME type
    const extMime = fromExt ? EXTENSION_TO_MIME[fromExt] : undefined
    if (extMime && extMime === detected.mimeType) {
      return {
        mimeType: detected.mimeType,
        extension: fromExt
      }
    }
    return detected
  }

  if (fromExt) {
    return {
      mimeType: EXTENSION_TO_MIME[fromExt] ?? 'application/octet-stream',
      extension: fromExt
    }
  }

  return {
    mimeType: 'application/octet-stream',
    extension: 'bin'
  }
}

export function getMimeTypeFromExtension(ext: string): string {
  const normalized = sanitizeExtension(ext)
  return EXTENSION_TO_MIME[normalized] ?? 'application/octet-stream'
}
