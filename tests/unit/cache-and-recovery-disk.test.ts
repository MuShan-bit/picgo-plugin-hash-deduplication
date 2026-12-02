import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { IndexCache, PendingRecoveryStore, createEmptyIndex } from '../../src/lib'

const SAMPLE_HASH = 'a'.repeat(64)

describe('Disk-Backed IndexCache and PendingRecoveryStore', () => {
  it('persists index snapshots to disk, respects TTL expiration, and supports invalidation', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-disk-cache-'))
    let nowMs = 5_000_000

    try {
      const key = 'owner/repo@main:.picgo/index.json'
      const cacheA = new IndexCache({
        ttlMs: 30_000,
        cacheDir,
        enableDiskCache: true,
        now: () => nowMs
      })

      const idx = createEmptyIndex()
      idx.images[SAMPLE_HASH] = {
        path: `images/${SAMPLE_HASH}.png`,
        url: `https://raw.githubusercontent.com/owner/repo/main/images/${SAMPLE_HASH}.png`,
        size: 123,
        mimeType: 'image/png',
        createdAt: '2026-12-02T00:00:00.000Z'
      }

      await cacheA.set(key, { index: idx, remoteSha: 'sha-1', etag: '"etag-1"' })

      // Fresh read from a brand-new IndexCache instance (simulating separate CLI invocation)
      const cacheB = new IndexCache({
        ttlMs: 30_000,
        cacheDir,
        enableDiskCache: true,
        now: () => nowMs + 10_000
      })
      const hitFresh = await cacheB.get(key)
      expect(hitFresh).not.toBeNull()
      expect(hitFresh?.isFresh).toBe(true)
      expect(hitFresh?.snapshot.etag).toBe('"etag-1"')
      expect(hitFresh?.snapshot.index.images[SAMPLE_HASH].size).toBe(123)

      // Expired read retains snapshot & ETag for 304 revalidation, but marks isFresh=false
      const cacheC = new IndexCache({
        ttlMs: 30_000,
        cacheDir,
        enableDiskCache: true,
        now: () => nowMs + 60_000
      })
      const hitStale = await cacheC.get(key)
      expect(hitStale).not.toBeNull()
      expect(hitStale?.isFresh).toBe(false)
      expect(hitStale?.snapshot.etag).toBe('"etag-1"')

      await cacheC.invalidate(key)
      expect(await cacheC.get(key)).toBeNull()
    } finally {
      await fs.rm(cacheDir, { recursive: true, force: true })
    }
  })

  it('persists and clears pending recovery entries across process restarts', async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-disk-pending-'))
    const key = 'owner/repo@main:.picgo/index.json'

    try {
      const storeA = new PendingRecoveryStore({ cacheDir, enableDiskPersistence: true })
      await storeA.add(key, {
        [SAMPLE_HASH]: {
          path: `images/${SAMPLE_HASH}.png`,
          url: `https://raw.githubusercontent.com/owner/repo/main/images/${SAMPLE_HASH}.png`,
          size: 456,
          mimeType: 'image/png',
          createdAt: '2026-12-02T00:00:00.000Z'
        }
      })

      const storeB = new PendingRecoveryStore({ cacheDir, enableDiskPersistence: true })
      const loaded = await storeB.getAll(key)
      expect(loaded[SAMPLE_HASH]?.size).toBe(456)

      await storeB.remove(key, [SAMPLE_HASH])
      const storeC = new PendingRecoveryStore({ cacheDir, enableDiskPersistence: true })
      expect(Object.keys(await storeC.getAll(key))).toHaveLength(0)
    } finally {
      await fs.rm(cacheDir, { recursive: true, force: true })
    }
  })
})
