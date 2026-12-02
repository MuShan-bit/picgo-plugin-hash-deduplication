export type StorageProviderKind = 'github' | 'aliyun-oss' | 'tencent-cos'

export type StorageGetTextResult =
  | { status: 'not_modified'; etag?: string }
  | { status: 'not_found' }
  | {
      status: 'found'
      content: string
      versionToken: string
      size: number
      etag?: string
    }

export interface StorageObjectMeta {
  path: string
  size: number
  etag?: string
  sha256?: string
  gitBlobSha1?: string
}

export interface StoragePutObjectParams {
  path: string
  content: Buffer
  contentType: string
  message?: string
  /** Expected remote version token (GitHub SHA or OSS/COS ETag) for optimistic concurrency */
  expectedVersion?: string
  /** Prevent overwriting an existing object (e.g. OSS x-oss-forbid-overwrite / COS If-None-Match: *) */
  createOnly?: boolean
  /** Custom metadata key-value pairs stored with the object (e.g. { sha256 }) */
  metadata?: Record<string, string>
}

export interface StoragePutObjectResult {
  path: string
  versionToken: string
  etag?: string
}

/**
 * Storage-agnostic adapter interface allowing SHA-256 deduplication, remote index management,
 * caching, and optimistic concurrency to run across GitHub, Aliyun OSS, Tencent COS, and other backends.
 */
export interface StorageAdapter {
  readonly kind: StorageProviderKind
  readonly cacheNamespace: string

  getTextFile(filePath: string, options?: { etag?: string }): Promise<StorageGetTextResult>
  putObject(params: StoragePutObjectParams): Promise<StoragePutObjectResult>
  verifyObjectExists(filePath: string): Promise<boolean>
  getObjectMeta(filePath: string): Promise<StorageObjectMeta | null>

  /**
   * Determines whether an existing remote object's metadata proves identical binary content
   * to the local buffer without downloading the object payload.
   */
  isSameContent(
    meta: StorageObjectMeta,
    localBuffer: Buffer,
    localSha256: string,
    localGitBlobSha1: string
  ): boolean

  buildPublicUrl(filePath: string): string
}
