import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  UnsupportedImageInputError,
  calculateGitBlobSha1,
  calculateSha256,
  detectImageMetadata,
  extractImageBuffer,
  isValidSha256
} from '../../src/lib'

// Minimal valid magic-byte payloads for common formats
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
])
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const WEBP_BYTES = Buffer.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20
])
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00', 'binary')
const SVG_BYTES = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>', 'utf8')
const BMP_BYTES = Buffer.from([0x42, 0x4d, 0x1e, 0x00, 0x00, 0x00])
const ICO_BYTES = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00])
const TIFF_BYTES = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00])
const AVIF_BYTES = Buffer.from([
  0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00
])

describe('Content SHA-256 Hashing', () => {
  it('produces the exact same SHA-256 for identical image content with different filenames', () => {
    const bufA = extractImageBuffer({ buffer: Buffer.from(PNG_BYTES), fileName: 'alpha.png' })
    const bufB = extractImageBuffer({ buffer: Buffer.from(PNG_BYTES), fileName: 'renamed-2026.png' })

    const hashA = calculateSha256(bufA)
    const hashB = calculateSha256(bufB)

    expect(hashA).toBe(hashB)
    expect(isValidSha256(hashA)).toBe(true)
  })

  it('produces the exact same SHA-256 for identical image content stored in different directories', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-dedup-hash-'))
    try {
      const dirA = path.join(tmpRoot, 'folder-a')
      const dirB = path.join(tmpRoot, 'nested', 'folder-b')
      await fs.mkdir(dirA, { recursive: true })
      await fs.mkdir(dirB, { recursive: true })

      const fileA = path.join(dirA, 'photo.png')
      const fileB = path.join(dirB, 'copy.png')
      await fs.writeFile(fileA, PNG_BYTES)
      await fs.writeFile(fileB, PNG_BYTES)

      const hashA = calculateSha256(await fs.readFile(fileA))
      const hashB = calculateSha256(await fs.readFile(fileB))

      expect(hashA).toBe(hashB)
    } finally {
      await fs.rm(tmpRoot, { recursive: true, force: true })
    }
  })

  it('produces different SHA-256 hashes for different binary content (even 1-bit difference)', () => {
    const modified = Buffer.from(PNG_BYTES)
    modified[modified.length - 1] ^= 0x01

    expect(calculateSha256(PNG_BYTES)).not.toBe(calculateSha256(modified))
  })

  it('handles empty files in calculateSha256 and rejects empty binary payloads in extractImageBuffer', () => {
    const empty = Buffer.alloc(0)
    // Well-known SHA-256 of empty byte sequence
    expect(calculateSha256(empty)).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    )
    // Well-known Git empty blob SHA-1
    expect(calculateGitBlobSha1(empty)).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')

    expect(() => extractImageBuffer({ buffer: empty, fileName: 'empty.png' })).toThrow(
      UnsupportedImageInputError
    )
  })

  it('hashes large images (5 MB) deterministically and accurately', () => {
    const largeBuffer = crypto.randomBytes(5 * 1024 * 1024)
    const expected = crypto.createHash('sha256').update(largeBuffer).digest('hex')

    const hash1 = calculateSha256(largeBuffer)
    const hash2 = calculateSha256(Buffer.from(largeBuffer))

    expect(hash1).toBe(expected)
    expect(hash2).toBe(expected)
    expect(isValidSha256(hash1)).toBe(true)
  })

  it('hashes and detects MIME types across common image formats', () => {
    const cases = [
      { buf: PNG_BYTES, ext: '.png', expectedMime: 'image/png', expectedExt: 'png' },
      { buf: JPEG_BYTES, ext: '.jpeg', expectedMime: 'image/jpeg', expectedExt: 'jpeg' },
      { buf: WEBP_BYTES, ext: '.webp', expectedMime: 'image/webp', expectedExt: 'webp' },
      { buf: GIF_BYTES, ext: '.gif', expectedMime: 'image/gif', expectedExt: 'gif' },
      { buf: SVG_BYTES, ext: '.svg', expectedMime: 'image/svg+xml', expectedExt: 'svg' },
      { buf: BMP_BYTES, ext: '.bmp', expectedMime: 'image/bmp', expectedExt: 'bmp' },
      { buf: ICO_BYTES, ext: '.ico', expectedMime: 'image/x-icon', expectedExt: 'ico' },
      { buf: TIFF_BYTES, ext: '.tiff', expectedMime: 'image/tiff', expectedExt: 'tiff' },
      { buf: AVIF_BYTES, ext: '.avif', expectedMime: 'image/avif', expectedExt: 'avif' }
    ]

    const hashes = new Set<string>()
    for (const c of cases) {
      const hash = calculateSha256(c.buf)
      expect(isValidSha256(hash)).toBe(true)
      hashes.add(hash)

      const meta = detectImageMetadata(c.buf, c.ext)
      expect(meta.mimeType).toBe(c.expectedMime)
      expect(meta.extension).toBe(c.expectedExt)
    }

    expect(hashes.size).toBe(cases.length)
  })

  it('extracts identical binary buffers from base64Image with or without data URI prefix', () => {
    const b64 = PNG_BYTES.toString('base64')
    const raw = extractImageBuffer({ base64Image: b64 })
    const withDataUri = extractImageBuffer({ base64Image: `data:image/png;base64,${b64}` })

    expect(calculateSha256(raw)).toBe(calculateSha256(PNG_BYTES))
    expect(calculateSha256(withDataUri)).toBe(calculateSha256(PNG_BYTES))
  })
})
