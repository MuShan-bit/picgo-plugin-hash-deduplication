import { isValidSha256 } from '../hash/sha256'
import { CorruptedIndexError } from '../utils/errors'
import { normalizeRepoPath } from '../utils/naming'

export const INDEX_SCHEMA_VERSION = 1

export interface HashIndexEntry {
  path: string
  url: string
  size: number
  mimeType: string
  createdAt: string
}

export interface HashIndex {
  version: number
  images: Record<string, HashIndexEntry>
}

export function createEmptyIndex(): HashIndex {
  return {
    version: INDEX_SCHEMA_VERSION,
    images: {}
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateEntry(hash: string, rawEntry: unknown, indexPath: string): HashIndexEntry {
  if (!isPlainObject(rawEntry)) {
    throw new CorruptedIndexError(indexPath, `Entry for hash "${hash}" must be a JSON object`)
  }

  const { path: filePath, url, size, mimeType, createdAt } = rawEntry

  if (typeof filePath !== 'string' || normalizeRepoPath(filePath).length === 0) {
    throw new CorruptedIndexError(indexPath, `Entry "${hash}" has an invalid "path" field`)
  }

  if (typeof url !== 'string' || url.trim().length === 0) {
    throw new CorruptedIndexError(indexPath, `Entry "${hash}" has an invalid "url" field`)
  }

  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
    throw new CorruptedIndexError(indexPath, `Entry "${hash}" has an invalid "size" field`)
  }

  if (typeof mimeType !== 'string' || mimeType.trim().length === 0) {
    throw new CorruptedIndexError(indexPath, `Entry "${hash}" has an invalid "mimeType" field`)
  }

  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) {
    throw new CorruptedIndexError(indexPath, `Entry "${hash}" has an invalid "createdAt" timestamp`)
  }

  return {
    path: normalizeRepoPath(filePath),
    url: url.trim(),
    size,
    mimeType: mimeType.trim(),
    createdAt: createdAt.trim()
  }
}

/**
 * Parses and strictly validates the remote `.picgo/index.json` payload.
 * Never silently repairs or discards corrupted remote indexes.
 */
export function parseAndValidateIndex(rawJson: string, indexPath: string): HashIndex {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    throw new CorruptedIndexError(indexPath, 'Index file is empty')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch (err) {
    throw new CorruptedIndexError(
      indexPath,
      `JSON syntax error (${err instanceof Error ? err.message : String(err)})`,
      err
    )
  }

  if (!isPlainObject(parsed)) {
    throw new CorruptedIndexError(indexPath, 'Root value must be a JSON object')
  }

  if (parsed.version !== INDEX_SCHEMA_VERSION) {
    throw new CorruptedIndexError(
      indexPath,
      `Unsupported index schema version "${String(parsed.version)}" (expected ${INDEX_SCHEMA_VERSION})`
    )
  }

  if (!isPlainObject(parsed.images)) {
    throw new CorruptedIndexError(indexPath, 'Field "images" must be a JSON object')
  }

  const normalizedImages: Record<string, HashIndexEntry> = {}
  for (const [rawHash, rawEntry] of Object.entries(parsed.images)) {
    if (!isValidSha256(rawHash)) {
      throw new CorruptedIndexError(indexPath, `Invalid SHA-256 key "${rawHash}" in "images"`)
    }
    const normalizedHash = rawHash.toLowerCase()
    normalizedImages[normalizedHash] = validateEntry(normalizedHash, rawEntry, indexPath)
  }

  return {
    version: INDEX_SCHEMA_VERSION,
    images: normalizedImages
  }
}

/**
 * Serializes a HashIndex deterministically with sorted keys for clean Git diffs.
 */
export function serializeIndex(index: HashIndex): string {
  const sortedImages: Record<string, HashIndexEntry> = {}
  const sortedKeys = Object.keys(index.images).sort()
  for (const key of sortedKeys) {
    const entry = index.images[key]
    sortedImages[key] = {
      path: normalizeRepoPath(entry.path),
      url: entry.url,
      size: entry.size,
      mimeType: entry.mimeType,
      createdAt: entry.createdAt
    }
  }

  const payload: HashIndex = {
    version: INDEX_SCHEMA_VERSION,
    images: sortedImages
  }

  return `${JSON.stringify(payload, null, 2)}\n`
}

export function cloneIndex(index: HashIndex): HashIndex {
  const images: Record<string, HashIndexEntry> = {}
  for (const [hash, entry] of Object.entries(index.images)) {
    images[hash] = { ...entry }
  }
  return {
    version: index.version,
    images
  }
}
