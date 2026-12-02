import { IndexCache, PendingRecoveryStore } from '../cache/index-cache'
import { Translator, createTranslator } from '../i18n'
import { StorageAdapter } from '../storage/types'
import { GitHubApiError, IndexUpdateError } from '../utils/errors'
import { normalizeRepoPath } from '../utils/naming'
import { KeyedAsyncMutex, withOptimisticRetry } from './concurrency'
import {
  HashIndex,
  HashIndexEntry,
  cloneIndex,
  createEmptyIndex,
  parseAndValidateIndex,
  serializeIndex
} from './index-validator'

export interface LoadedIndex {
  index: HashIndex
  remoteSha: string | null
  etag?: string
  fromCache: boolean
}

export interface IndexStoreOptions {
  adapter: StorageAdapter
  cache: IndexCache
  pendingStore: PendingRecoveryStore
  indexPath: string
  retryCount: number
  mutex?: KeyedAsyncMutex
  sleep?: (ms: number) => Promise<void>
  t?: Translator
  logger?: {
    info: (msg: string) => void
    warn: (msg: string) => void
    error: (msg: string) => void
  }
}

export interface CommitEntriesResult {
  index: HashIndex
  remoteSha: string | null
  wroteRemote: boolean
  canonicalEntries: Record<string, HashIndexEntry>
}

export class RemoteIndexStore {
  private readonly adapter: StorageAdapter
  private readonly cache: IndexCache
  private readonly pendingStore: PendingRecoveryStore
  private readonly indexPath: string
  private readonly retryCount: number
  private readonly mutex: KeyedAsyncMutex
  private readonly sleep?: (ms: number) => Promise<void>
  private readonly t: Translator
  private readonly logger?: IndexStoreOptions['logger']
  private readonly cacheKey: string

  constructor(options: IndexStoreOptions) {
    this.adapter = options.adapter
    this.cache = options.cache
    this.pendingStore = options.pendingStore
    this.indexPath = normalizeRepoPath(options.indexPath)
    this.retryCount = options.retryCount
    this.mutex = options.mutex ?? new KeyedAsyncMutex()
    this.sleep = options.sleep
    this.t = options.t ?? createTranslator()
    this.logger = options.logger
    this.cacheKey = `${this.adapter.cacheNamespace}:${this.indexPath}`
  }

  public getCacheKey(): string {
    return this.cacheKey
  }

  /**
   * Loads the remote hash index, leveraging TTL cache and ETag conditional requests (304)
   * to minimize remote API usage while keeping data consistent.
   */
  public async loadIndex(
    options: { forceRefresh?: boolean; skipEtag?: boolean } = {}
  ): Promise<LoadedIndex> {
    const cached = await this.cache.get(this.cacheKey)

    if (!options.forceRefresh && cached && cached.isFresh) {
      return {
        index: cloneIndex(cached.snapshot.index),
        remoteSha: cached.snapshot.remoteSha,
        etag: cached.snapshot.etag,
        fromCache: true
      }
    }

    const etagToSend = options.skipEtag ? undefined : cached?.snapshot.etag
    const response = await this.adapter.getTextFile(this.indexPath, {
      etag: etagToSend
    })

    if (response.status === 'not_modified' && cached) {
      await this.cache.refreshTtl(this.cacheKey)
      return {
        index: cloneIndex(cached.snapshot.index),
        remoteSha: cached.snapshot.remoteSha,
        etag: response.etag ?? cached.snapshot.etag,
        fromCache: true
      }
    }

    if (response.status === 'not_found') {
      const empty = createEmptyIndex()
      await this.cache.set(this.cacheKey, {
        index: empty,
        remoteSha: null
      })
      return {
        index: empty,
        remoteSha: null,
        fromCache: false
      }
    }

    if (response.status === 'found') {
      const parsed = parseAndValidateIndex(response.content, this.indexPath)
      await this.cache.set(this.cacheKey, {
        index: parsed,
        remoteSha: response.versionToken,
        etag: response.etag
      })
      return {
        index: cloneIndex(parsed),
        remoteSha: response.versionToken,
        etag: response.etag,
        fromCache: false
      }
    }

    // Should not happen (304 without cached snapshot); force clean fetch.
    return this.loadIndex({ forceRefresh: true, skipEtag: true })
  }

  /**
   * Atomically merges and commits one or more hash entries into `.picgo/index.json` using
   * storage optimistic concurrency control (GitHub SHA / OSS If-Match & x-oss-forbid-overwrite /
   * COS If-Match & If-None-Match) with automatic conflict retry & re-merge.
   *
   * On failure, queues the entries in `PendingRecoveryStore` so they can be indexed later.
   */
  public async commitEntries(
    entriesToUpsert: Record<string, HashIndexEntry>,
    options: {
      overwriteHashes?: Set<string>
      commitMessage?: string
      savePendingOnFailure?: boolean
    } = {}
  ): Promise<CommitEntriesResult> {
    const hashes = Object.keys(entriesToUpsert)
    if (hashes.length === 0) {
      const loaded = await this.loadIndex()
      return {
        index: loaded.index,
        remoteSha: loaded.remoteSha,
        wroteRemote: false,
        canonicalEntries: {}
      }
    }

    const overwriteHashes = options.overwriteHashes ?? new Set<string>()
    const savePendingOnFailure = options.savePendingOnFailure ?? true

    return this.mutex.runExclusive(this.cacheKey, async () => {
      try {
        return await withOptimisticRetry(
          async (attempt) => {
            const loaded = await this.loadIndex({
              forceRefresh: attempt > 0,
              skipEtag: attempt > 0
            })

            const merged = cloneIndex(loaded.index)
            const canonicalEntries: Record<string, HashIndexEntry> = {}
            let hasChanges = false

            for (const [hash, candidate] of Object.entries(entriesToUpsert)) {
              const existing = merged.images[hash]
              if (existing && !overwriteHashes.has(hash)) {
                // Another client concurrently indexed this exact hash; adopt canonical remote entry
                canonicalEntries[hash] = { ...existing }
                continue
              }

              const changed =
                !existing ||
                existing.path !== candidate.path ||
                existing.url !== candidate.url ||
                existing.size !== candidate.size ||
                existing.mimeType !== candidate.mimeType

              if (changed) {
                merged.images[hash] = { ...candidate }
                hasChanges = true
              }
              canonicalEntries[hash] = { ...merged.images[hash] }
            }

            if (!hasChanges) {
              return {
                index: merged,
                remoteSha: loaded.remoteSha,
                wroteRemote: false,
                canonicalEntries
              }
            }

            const serialized = serializeIndex(merged)
            const message =
              options.commitMessage ??
              (hashes.length === 1
                ? `chore(picgo): index image ${hashes[0].slice(0, 12)}`
                : `chore(picgo): index ${hashes.length} images`)

            const putRes = await this.adapter.putObject({
              path: this.indexPath,
              content: Buffer.from(serialized, 'utf8'),
              contentType: 'application/json; charset=utf-8',
              message,
              expectedVersion: loaded.remoteSha ?? undefined,
              createOnly: loaded.remoteSha === null
            })

            await this.cache.set(this.cacheKey, {
              index: merged,
              remoteSha: putRes.versionToken,
              etag: putRes.etag
            })

            return {
              index: merged,
              remoteSha: putRes.versionToken,
              wroteRemote: true,
              canonicalEntries
            }
          },
          {
            maxRetries: this.retryCount,
            sleep: this.sleep,
            onRetry: (attempt, err, delayMs) => {
              this.logger?.warn(
                this.t('GITHUB_DEDUP_LOG_INDEX_RETRY', {
                  attempt,
                  path: this.indexPath,
                  reason: err instanceof Error ? err.message : String(err),
                  delayMs
                })
              )
            }
          }
        )
      } catch (err) {
        let queuedForRecovery = false
        if (savePendingOnFailure) {
          queuedForRecovery = await this.pendingStore.add(this.cacheKey, entriesToUpsert)
        }

        const uploadedEntries = Object.entries(entriesToUpsert).map(([sha256, entry]) => ({
          sha256,
          path: entry.path,
          url: entry.url
        }))

        throw new IndexUpdateError(
          this.indexPath,
          err instanceof Error ? err.message : String(err),
          {
            uploadedEntries,
            queuedForRecovery,
            cause: err,
            statusCode: err instanceof GitHubApiError ? err.statusCode : undefined
          }
        )
      }
    })
  }

  /**
   * Attempts to flush previously uploaded images whose index updates failed earlier.
   */
  public async reconcilePendingEntries(): Promise<number> {
    const pending = await this.pendingStore.getAll(this.cacheKey)
    const hashes = Object.keys(pending)
    if (hashes.length === 0) {
      return 0
    }

    const result = await this.commitEntries(pending, {
      commitMessage: `chore(picgo): recover ${hashes.length} pending index entr${
        hashes.length === 1 ? 'y' : 'ies'
      }`,
      savePendingOnFailure: false
    })

    await this.pendingStore.remove(this.cacheKey, hashes)
    return result.wroteRemote ? hashes.length : 0
  }

  public async getPendingEntries(): Promise<Record<string, HashIndexEntry>> {
    return this.pendingStore.getAll(this.cacheKey)
  }
}
