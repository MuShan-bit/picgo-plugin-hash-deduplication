import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { HashIndex, HashIndexEntry, cloneIndex } from '../index-manager/index-validator'

export interface CachedIndexSnapshot {
  index: HashIndex
  remoteSha: string | null
  etag?: string
  fetchedAt: number
  expiresAt: number
}

export interface CacheLookupResult {
  snapshot: CachedIndexSnapshot
  isFresh: boolean
}

export interface IndexCacheOptions {
  ttlMs: number
  cacheDir?: string
  enableDiskCache?: boolean
  now?: () => number
}

function hashCacheKey(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)
}

function getDefaultCacheDir(): string {
  return path.join(os.tmpdir(), 'picgo-plugin-hash-deduplication-cache')
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  await fs.writeFile(tmpFile, JSON.stringify(data), 'utf8')
  await fs.rename(tmpFile, filePath)
}

/**
 * Two-tier (in-memory + optional disk) cache for the remote GitHub hash index.
 * Supports TTL expiration as well as storing ETag headers for zero-rate-limit 304 revalidation.
 */
export class IndexCache {
  private readonly memory = new Map<string, CachedIndexSnapshot>()
  private readonly ttlMs: number
  private readonly cacheDir: string
  private readonly enableDiskCache: boolean
  private readonly now: () => number

  constructor(options: IndexCacheOptions) {
    this.ttlMs = Math.max(0, options.ttlMs)
    this.cacheDir = options.cacheDir ?? getDefaultCacheDir()
    this.enableDiskCache = options.enableDiskCache ?? true
    this.now = options.now ?? (() => Date.now())
  }

  private getDiskPath(key: string): string {
    return path.join(this.cacheDir, `index-${hashCacheKey(key)}.json`)
  }

  public async get(key: string): Promise<CacheLookupResult | null> {
    let snapshot = this.memory.get(key)

    if (!snapshot && this.enableDiskCache) {
      try {
        const raw = await fs.readFile(this.getDiskPath(key), 'utf8')
        const parsed = JSON.parse(raw) as CachedIndexSnapshot
        if (
          parsed &&
          typeof parsed === 'object' &&
          parsed.index &&
          typeof parsed.fetchedAt === 'number' &&
          typeof parsed.expiresAt === 'number'
        ) {
          snapshot = parsed
          this.memory.set(key, snapshot)
        }
      } catch {
        // Cache miss or unreadable disk cache: safely ignore and fetch from GitHub.
      }
    }

    if (!snapshot) {
      return null
    }

    const currentTime = this.now()
    const isFresh = this.ttlMs > 0 && currentTime < snapshot.expiresAt

    return {
      snapshot: {
        ...snapshot,
        index: cloneIndex(snapshot.index)
      },
      isFresh
    }
  }

  public async set(
    key: string,
    value: {
      index: HashIndex
      remoteSha: string | null
      etag?: string
    }
  ): Promise<CachedIndexSnapshot> {
    const fetchedAt = this.now()
    const snapshot: CachedIndexSnapshot = {
      index: cloneIndex(value.index),
      remoteSha: value.remoteSha,
      etag: value.etag,
      fetchedAt,
      expiresAt: fetchedAt + this.ttlMs
    }

    this.memory.set(key, snapshot)

    if (this.enableDiskCache) {
      try {
        await atomicWriteJson(this.getDiskPath(key), snapshot)
      } catch {
        // Disk cache persistence is best-effort; never fail uploads due to local cache I/O.
      }
    }

    return {
      ...snapshot,
      index: cloneIndex(snapshot.index)
    }
  }

  public async refreshTtl(key: string): Promise<void> {
    const existing = this.memory.get(key)
    if (!existing) {
      return
    }
    const fetchedAt = this.now()
    const updated: CachedIndexSnapshot = {
      ...existing,
      fetchedAt,
      expiresAt: fetchedAt + this.ttlMs
    }
    this.memory.set(key, updated)

    if (this.enableDiskCache) {
      try {
        await atomicWriteJson(this.getDiskPath(key), updated)
      } catch {
        // Best-effort disk sync.
      }
    }
  }

  public async invalidate(key: string): Promise<void> {
    this.memory.delete(key)
    if (this.enableDiskCache) {
      try {
        await fs.unlink(this.getDiskPath(key))
      } catch {
        // Ignore if file does not exist.
      }
    }
  }
}

/**
 * Persistent local recovery journal for images that uploaded to GitHub successfully
 * but failed to commit into the remote `.picgo/index.json`.
 */
export class PendingRecoveryStore {
  private readonly memory = new Map<string, Record<string, HashIndexEntry>>()
  private readonly cacheDir: string
  private readonly enableDiskPersistence: boolean

  constructor(options: { cacheDir?: string; enableDiskPersistence?: boolean } = {}) {
    this.cacheDir = options.cacheDir ?? getDefaultCacheDir()
    this.enableDiskPersistence = options.enableDiskPersistence ?? true
  }

  private getDiskPath(key: string): string {
    return path.join(this.cacheDir, `pending-${hashCacheKey(key)}.json`)
  }

  public async getAll(key: string): Promise<Record<string, HashIndexEntry>> {
    const inMemory = this.memory.get(key)
    if (inMemory) {
      return { ...inMemory }
    }

    if (this.enableDiskPersistence) {
      try {
        const raw = await fs.readFile(this.getDiskPath(key), 'utf8')
        const parsed = JSON.parse(raw) as Record<string, HashIndexEntry>
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          this.memory.set(key, parsed)
          return { ...parsed }
        }
      } catch {
        // No pending entries on disk.
      }
    }

    return {}
  }

  public async add(key: string, entries: Record<string, HashIndexEntry>): Promise<boolean> {
    const existing = await this.getAll(key)
    const merged: Record<string, HashIndexEntry> = {
      ...existing,
      ...entries
    }
    this.memory.set(key, merged)

    if (!this.enableDiskPersistence) {
      return true
    }

    try {
      await atomicWriteJson(this.getDiskPath(key), merged)
      return true
    } catch {
      return true // Still preserved in memory for the active session
    }
  }

  public async remove(key: string, hashes: string[]): Promise<void> {
    if (hashes.length === 0) {
      return
    }
    const existing = await this.getAll(key)
    for (const hash of hashes) {
      delete existing[hash]
    }

    if (Object.keys(existing).length === 0) {
      this.memory.delete(key)
      if (this.enableDiskPersistence) {
        try {
          await fs.unlink(this.getDiskPath(key))
        } catch {
          // Ignore missing file.
        }
      }
      return
    }

    this.memory.set(key, existing)
    if (this.enableDiskPersistence) {
      try {
        await atomicWriteJson(this.getDiskPath(key), existing)
      } catch {
        // Best-effort persistence.
      }
    }
  }
}
