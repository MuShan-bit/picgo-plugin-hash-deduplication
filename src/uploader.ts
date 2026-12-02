import path from 'node:path'
import type { IImgInfo, IPicGo } from 'picgo'
import { IndexCache, PendingRecoveryStore } from './cache/index-cache'
import {
  ALIYUN_CONFIG_KEY,
  CONFIG_KEY,
  RawAliyunDedupConfig,
  RawGitHubDedupConfig,
  RawTcyunDedupConfig,
  ResolvedAliyunDedupConfig,
  ResolvedGitHubDedupConfig,
  ResolvedSharedDedupConfig,
  ResolvedTcyunDedupConfig,
  TCYUN_CONFIG_KEY,
  parseAndValidateAliyunConfig,
  parseAndValidateConfig,
  parseAndValidateTcyunConfig
} from './config'
import type { FetchLike } from './github/client'
import { calculateGitBlobSha1, calculateSha256, extractImageBuffer } from './hash/sha256'
import { LocaleKey, Translator, createTranslator, registerPluginLocales, translate } from './i18n'
import { withOptimisticRetry } from './index-manager/concurrency'
import { RemoteIndexStore } from './index-manager/index-store'
import { HashIndex, HashIndexEntry } from './index-manager/index-validator'
import { AliyunOssStorageAdapter } from './storage/aliyun-oss'
import { GitHubStorageAdapter } from './storage/github-adapter'
import { TencentCosStorageAdapter } from './storage/tencent-cos'
import { StorageAdapter } from './storage/types'
import {
  ConflictError,
  GitHubApiError,
  ImageUploadError,
  PicGoDedupError
} from './utils/errors'
import { detectImageMetadata } from './utils/mime'
import {
  buildTargetRepoPath,
  disambiguateRepoPath,
  generateRelativeFileName
} from './utils/naming'

export interface UploadLogger {
  info: (msg: string) => void
  warn: (msg: string) => void
  error: (msg: string) => void
}

export interface UploaderDependencies {
  fetchImpl?: FetchLike
  cache?: IndexCache
  pendingStore?: PendingRecoveryStore
  sleep?: (ms: number) => Promise<void>
  now?: () => Date
  t?: Translator
  logger?: UploadLogger
}

export interface UploadItemResult {
  sha256: string
  path: string
  url: string
  size: number
  mimeType: string
  deduplicated: boolean
  uploaded: boolean
  recoveredExisting: boolean
}

interface PreparedImage {
  originalIndex: number
  item: IImgInfo
  buffer: Buffer
  sha256: string
  gitBlobSha1: string
  size: number
  mimeType: string
  extension: string
}

const MAX_COLLISION_ATTEMPTS = 10

/**
 * Storage-agnostic SHA-256 deduplication upload engine shared by GitHub, Aliyun OSS,
 * Tencent Cloud COS, and any custom `StorageAdapter`.
 */
export class DedupUploadEngine {
  private readonly config: ResolvedSharedDedupConfig
  private readonly adapter: StorageAdapter
  private readonly cache: IndexCache
  private readonly pendingStore: PendingRecoveryStore
  private readonly indexStore: RemoteIndexStore
  private readonly sleep?: (ms: number) => Promise<void>
  private readonly now: () => Date
  private readonly t: Translator
  private readonly logger?: UploadLogger

  constructor(
    config: ResolvedSharedDedupConfig,
    adapter: StorageAdapter,
    deps: UploaderDependencies = {}
  ) {
    this.config = config
    this.adapter = adapter
    this.sleep = deps.sleep
    this.now = deps.now ?? (() => new Date())
    this.t = deps.t ?? createTranslator()
    this.logger = deps.logger

    this.cache =
      deps.cache ??
      new IndexCache({
        ttlMs: config.cacheTtlSeconds * 1000
      })
    this.pendingStore = deps.pendingStore ?? new PendingRecoveryStore()
    this.indexStore = new RemoteIndexStore({
      adapter: this.adapter,
      cache: this.cache,
      pendingStore: this.pendingStore,
      indexPath: config.indexPath,
      retryCount: config.retryCount,
      sleep: this.sleep,
      t: this.t,
      logger: this.logger
    })
  }

  public getIndexStore(): RemoteIndexStore {
    return this.indexStore
  }

  public getAdapter(): StorageAdapter {
    return this.adapter
  }

  /**
   * Resolves the URL returned to PicGo when reusing an existing index entry.
   * Applies local `cdnPrefix` override when configured, otherwise reuses the stored URL.
   */
  private resolveEntryUrl(entry: HashIndexEntry): string {
    if (this.config.cdnPrefix) {
      return this.adapter.buildPublicUrl(entry.path)
    }
    return entry.url || this.adapter.buildPublicUrl(entry.path)
  }

  private isCreateCollisionConflict(err: unknown): boolean {
    if (!(err instanceof ConflictError)) {
      return false
    }
    if (err.statusCode === 422 || err.statusCode === 412) {
      return true
    }
    if (this.adapter.kind === 'aliyun-oss' && err.statusCode === 409) {
      return true
    }
    return false
  }

  /**
   * Uploads an image binary through `StorageAdapter`, handling:
   * - Unindexed existing remote object with identical binary content (metadata verification without downloading)
   * - Filename collision with different content (automatic short-hash disambiguation)
   * - Transient conflicts / 5xx retries
   */
  private async uploadImageBinary(
    prepared: PreparedImage,
    initialPath: string,
    occupiedPaths: Set<string>
  ): Promise<{ path: string; uploaded: boolean; recoveredExisting: boolean }> {
    let candidatePath = initialPath
    let collisionAttempt = 0

    while (occupiedPaths.has(candidatePath) && collisionAttempt < MAX_COLLISION_ATTEMPTS) {
      collisionAttempt++
      candidatePath = disambiguateRepoPath(initialPath, prepared.sha256, collisionAttempt)
    }

    while (collisionAttempt <= MAX_COLLISION_ATTEMPTS) {
      try {
        await withOptimisticRetry(
          async () => {
            await this.adapter.putObject({
              path: candidatePath,
              content: prepared.buffer,
              contentType: prepared.mimeType,
              message: `feat(picgo): upload image ${path.posix.basename(candidatePath)}`,
              createOnly: true,
              metadata: {
                sha256: prepared.sha256
              }
            })
          },
          {
            maxRetries: this.config.retryCount,
            sleep: this.sleep,
            shouldRetry: (err) => !this.isCreateCollisionConflict(err),
            onRetry: (attempt, _err, delayMs) => {
              this.logger?.warn(
                this.t('GITHUB_DEDUP_LOG_UPLOAD_RETRY', {
                  attempt,
                  path: candidatePath,
                  delayMs
                })
              )
            }
          }
        )

        occupiedPaths.add(candidatePath)
        return {
          path: candidatePath,
          uploaded: true,
          recoveredExisting: false
        }
      } catch (err) {
        if (err instanceof ConflictError) {
          const remoteMeta = await this.adapter.getObjectMeta(candidatePath)
          if (remoteMeta) {
            if (
              this.adapter.isSameContent(
                remoteMeta,
                prepared.buffer,
                prepared.sha256,
                prepared.gitBlobSha1
              )
            ) {
              this.logger?.info(
                this.t('GITHUB_DEDUP_LOG_RECOVERED_EXISTING', { path: candidatePath })
              )
              occupiedPaths.add(candidatePath)
              return {
                path: candidatePath,
                uploaded: false,
                recoveredExisting: true
              }
            }

            // Different binary content occupies this filename -> disambiguate!
            occupiedPaths.add(candidatePath)
            collisionAttempt++
            if (collisionAttempt > MAX_COLLISION_ATTEMPTS) {
              throw new ImageUploadError(
                candidatePath,
                'Unable to find a collision-free filename after multiple attempts.',
                err,
                err.statusCode
              )
            }
            candidatePath = disambiguateRepoPath(initialPath, prepared.sha256, collisionAttempt)
            continue
          }
        }

        if (err instanceof PicGoDedupError) {
          throw err
        }
        throw new ImageUploadError(
          candidatePath,
          err instanceof Error ? err.message : String(err),
          err,
          err instanceof GitHubApiError ? err.statusCode : undefined
        )
      }
    }

    throw new ImageUploadError(
      candidatePath,
      'Exceeded maximum filename collision resolution attempts.'
    )
  }

  private collectOccupiedPaths(index: HashIndex): Set<string> {
    const occupied = new Set<string>()
    for (const entry of Object.values(index.images)) {
      occupied.add(entry.path)
    }
    return occupied
  }

  /**
   * Executes the full deduplicated upload pipeline for a batch of PicGo image items.
   */
  public async uploadBatch(items: IImgInfo[]): Promise<UploadItemResult[]> {
    if (!Array.isArray(items) || items.length === 0) {
      return []
    }

    // 1. Validate inputs and compute SHA-256 directly from original binary buffers
    const preparedItems: PreparedImage[] = items.map((item, originalIndex) => {
      const buffer = extractImageBuffer(item)
      const sha256 = calculateSha256(buffer)
      const gitBlobSha1 = calculateGitBlobSha1(buffer)
      const metadata = detectImageMetadata(buffer, item.extname, item.fileName)

      return {
        originalIndex,
        item,
        buffer,
        sha256,
        gitBlobSha1,
        size: buffer.byteLength,
        mimeType: metadata.mimeType,
        extension: metadata.extension
      }
    })

    // 2. Best-effort flush of previously failed pending index entries before lookup
    try {
      const recoveredCount = await this.indexStore.reconcilePendingEntries()
      if (recoveredCount > 0) {
        this.logger?.info(
          this.t('GITHUB_DEDUP_LOG_RECOVERED_PENDING', { count: recoveredCount })
        )
      }
    } catch (err) {
      this.logger?.warn(
        this.t('GITHUB_DEDUP_LOG_PENDING_DEFERRED', {
          reason: err instanceof Error ? err.message : String(err)
        })
      )
    }

    // 3. Load remote hash index once for the batch (uses cache + ETag 304)
    const loaded = await this.indexStore.loadIndex()
    const currentIndex = loaded.index
    const occupiedPaths = this.collectOccupiedPaths(currentIndex)

    const batchResolved = new Map<string, UploadItemResult>()
    const entriesToCommit: Record<string, HashIndexEntry> = {}
    const overwriteHashes = new Set<string>()
    const results: UploadItemResult[] = new Array(preparedItems.length)
    const pendingResultIndices = new Map<string, number[]>()

    try {
      for (const prepared of preparedItems) {
        // 4a. Within-batch deduplication
        const alreadyInBatch = batchResolved.get(prepared.sha256)
        if (alreadyInBatch) {
          results[prepared.originalIndex] = {
            ...alreadyInBatch,
            deduplicated: true,
            uploaded: false,
            recoveredExisting: false
          }
          const idxList = pendingResultIndices.get(prepared.sha256)
          if (idxList) {
            idxList.push(prepared.originalIndex)
          }
          continue
        }

        // 4b. Remote hash index lookup
        const existingEntry = currentIndex.images[prepared.sha256]
        let canReuseExisting = false

        if (existingEntry) {
          if (this.config.enableVerification) {
            const existsRemotely = await this.adapter.verifyObjectExists(existingEntry.path)
            if (existsRemotely) {
              canReuseExisting = true
            } else {
              this.logger?.warn(
                this.t('GITHUB_DEDUP_LOG_MISSING_REMOTE', {
                  hash: prepared.sha256.slice(0, 12),
                  path: existingEntry.path
                })
              )
              occupiedPaths.delete(existingEntry.path)
              overwriteHashes.add(prepared.sha256)
            }
          } else {
            canReuseExisting = true
          }
        }

        if (canReuseExisting && existingEntry) {
          const reusedUrl = this.resolveEntryUrl(existingEntry)
          const result: UploadItemResult = {
            sha256: prepared.sha256,
            path: existingEntry.path,
            url: reusedUrl,
            size: existingEntry.size,
            mimeType: existingEntry.mimeType,
            deduplicated: true,
            uploaded: false,
            recoveredExisting: false
          }
          batchResolved.set(prepared.sha256, result)
          results[prepared.originalIndex] = result
          this.logger?.info(
            this.t('GITHUB_DEDUP_LOG_DEDUP_HIT', {
              hash: prepared.sha256.slice(0, 12),
              path: existingEntry.path
            })
          )
          continue
        }

        // 4c. Generate target filename and upload image binary
        const relativeFileName = generateRelativeFileName({
          strategy: this.config.namingStrategy,
          template: this.config.namingTemplate,
          sha256: prepared.sha256,
          extension: prepared.extension,
          originalFileName: prepared.item.fileName,
          now: this.now()
        })
        const initialRepoPath = buildTargetRepoPath(this.config.imageDir, relativeFileName)

        const uploadOutcome = await this.uploadImageBinary(
          prepared,
          initialRepoPath,
          occupiedPaths
        )

        const finalUrl = this.adapter.buildPublicUrl(uploadOutcome.path)
        const entry: HashIndexEntry = {
          path: uploadOutcome.path,
          url: finalUrl,
          size: prepared.size,
          mimeType: prepared.mimeType,
          createdAt: this.now().toISOString()
        }

        entriesToCommit[prepared.sha256] = entry

        const result: UploadItemResult = {
          sha256: prepared.sha256,
          path: entry.path,
          url: finalUrl,
          size: entry.size,
          mimeType: entry.mimeType,
          deduplicated: uploadOutcome.recoveredExisting,
          uploaded: uploadOutcome.uploaded,
          recoveredExisting: uploadOutcome.recoveredExisting
        }
        batchResolved.set(prepared.sha256, result)
        results[prepared.originalIndex] = result
        pendingResultIndices.set(prepared.sha256, [prepared.originalIndex])
      }
    } catch (uploadErr) {
      if (Object.keys(entriesToCommit).length > 0) {
        try {
          await this.indexStore.commitEntries(entriesToCommit, {
            overwriteHashes
          })
        } catch {
          // Already queued in PendingRecoveryStore by commitEntries
        }
      }
      throw uploadErr
    }

    // 5. Atomically commit all new / recovered / repaired entries into `.picgo/index.json`
    if (Object.keys(entriesToCommit).length > 0) {
      const commitResult = await this.indexStore.commitEntries(entriesToCommit, {
        overwriteHashes
      })

      for (const [hash, indices] of pendingResultIndices.entries()) {
        const canonical = commitResult.canonicalEntries[hash]
        if (canonical) {
          const canonicalUrl = this.resolveEntryUrl(canonical)
          for (const idx of indices) {
            results[idx] = {
              ...results[idx],
              path: canonical.path,
              url: canonicalUrl
            }
          }
        }
      }
    }

    return results
  }
}

export class GitHubDedupUploader extends DedupUploadEngine {
  constructor(config: ResolvedGitHubDedupConfig, deps: UploaderDependencies = {}) {
    const adapter = new GitHubStorageAdapter(
      {
        token: config.token,
        owner: config.owner,
        repo: config.repo,
        branch: config.branch,
        cdnPrefix: config.cdnPrefix,
        timeoutMs: config.timeoutMs,
        apiBaseUrl: config.apiBaseUrl
      },
      deps.fetchImpl
    )
    super(config, adapter, deps)
  }
}

export class AliyunDedupUploader extends DedupUploadEngine {
  constructor(config: ResolvedAliyunDedupConfig, deps: UploaderDependencies = {}) {
    const adapter = new AliyunOssStorageAdapter(
      {
        accessKeyId: config.accessKeyId,
        accessKeySecret: config.accessKeySecret,
        bucket: config.bucket,
        area: config.area,
        endpoint: config.endpoint,
        cdnPrefix: config.cdnPrefix,
        options: config.options,
        timeoutMs: config.timeoutMs
      },
      {
        fetchImpl: deps.fetchImpl,
        now: deps.now
      }
    )
    super(config, adapter, deps)
  }
}

export class TcyunDedupUploader extends DedupUploadEngine {
  constructor(config: ResolvedTcyunDedupConfig, deps: UploaderDependencies = {}) {
    const adapter = new TencentCosStorageAdapter(
      {
        secretId: config.secretId,
        secretKey: config.secretKey,
        bucket: config.bucket,
        appId: config.appId,
        area: config.area,
        endpoint: config.endpoint,
        cdnPrefix: config.cdnPrefix,
        options: config.options,
        timeoutMs: config.timeoutMs
      },
      {
        fetchImpl: deps.fetchImpl,
        now: deps.now
      }
    )
    super(config, adapter, deps)
  }
}

async function runPicGoUploader(
  ctx: IPicGo,
  options: {
    logPrefix: string
    errorTitleKey: LocaleKey
    createEngine: (deps: UploaderDependencies) => DedupUploadEngine
  },
  deps: UploaderDependencies = {}
): Promise<IPicGo> {
  registerPluginLocales(ctx)

  try {
    const engine = options.createEngine({
      ...deps,
      t: deps.t ?? createTranslator(ctx),
      logger: deps.logger ?? {
        info: (msg) => ctx.log.info(`[${options.logPrefix}] ${msg}`),
        warn: (msg) => ctx.log.warn(`[${options.logPrefix}] ${msg}`),
        error: (msg) => ctx.log.error(`[${options.logPrefix}] ${msg}`)
      }
    })

    const imgList = ctx.output ?? []
    const results = await engine.uploadBatch(imgList)

    for (let i = 0; i < imgList.length; i++) {
      const img = imgList[i]
      const res = results[i]
      if (!res) {
        continue
      }

      img.imgUrl = res.url
      img.url = res.url
      img.fileName = path.posix.basename(res.path)
      img.mimeType = res.mimeType
      img.size = res.size
      delete img.buffer
      delete img.base64Image
    }

    return ctx
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    ctx.log.error(`[${options.logPrefix}] ${message}`)
    ctx.emit('notification', {
      title: translate(ctx, options.errorTitleKey),
      body: message
    })
    throw err
  }
}

/**
 * Standard PicGo uploader `handle(ctx)` for `github-dedup`.
 */
export async function handlePicGoUpload(
  ctx: IPicGo,
  deps: UploaderDependencies = {}
): Promise<IPicGo> {
  return runPicGoUploader(
    ctx,
    {
      logPrefix: 'github-dedup',
      errorTitleKey: 'GITHUB_DEDUP_UPLOAD_FAILED_TITLE',
      createEngine: (resolvedDeps) => {
        const config = parseAndValidateConfig(ctx.getConfig<RawGitHubDedupConfig>(CONFIG_KEY))
        return new GitHubDedupUploader(config, resolvedDeps)
      }
    },
    deps
  )
}

/**
 * Standard PicGo uploader `handle(ctx)` for `aliyun-dedup`.
 */
export async function handleAliyunPicGoUpload(
  ctx: IPicGo,
  deps: UploaderDependencies = {}
): Promise<IPicGo> {
  return runPicGoUploader(
    ctx,
    {
      logPrefix: 'aliyun-dedup',
      errorTitleKey: 'ALIYUN_DEDUP_UPLOAD_FAILED_TITLE',
      createEngine: (resolvedDeps) => {
        const config = parseAndValidateAliyunConfig(
          ctx.getConfig<RawAliyunDedupConfig>(ALIYUN_CONFIG_KEY)
        )
        return new AliyunDedupUploader(config, resolvedDeps)
      }
    },
    deps
  )
}

/**
 * Standard PicGo uploader `handle(ctx)` for `tcyun-dedup`.
 */
export async function handleTcyunPicGoUpload(
  ctx: IPicGo,
  deps: UploaderDependencies = {}
): Promise<IPicGo> {
  return runPicGoUploader(
    ctx,
    {
      logPrefix: 'tcyun-dedup',
      errorTitleKey: 'TCYUN_DEDUP_UPLOAD_FAILED_TITLE',
      createEngine: (resolvedDeps) => {
        const config = parseAndValidateTcyunConfig(
          ctx.getConfig<RawTcyunDedupConfig>(TCYUN_CONFIG_KEY)
        )
        return new TcyunDedupUploader(config, resolvedDeps)
      }
    },
    deps
  )
}
