export type ErrorCode =
  | 'CONFIGURATION_ERROR'
  | 'UNSUPPORTED_IMAGE_INPUT'
  | 'AUTHENTICATION_ERROR'
  | 'REPOSITORY_NOT_FOUND'
  | 'BRANCH_NOT_FOUND'
  | 'BUCKET_NOT_FOUND'
  | 'RATE_LIMIT_ERROR'
  | 'CONFLICT_ERROR'
  | 'NETWORK_TIMEOUT'
  | 'GITHUB_API_ERROR'
  | 'CORRUPTED_INDEX'
  | 'IMAGE_UPLOAD_ERROR'
  | 'INDEX_UPDATE_ERROR'

export interface ErrorDetails {
  [key: string]: unknown
}

export class PicGoDedupError extends Error {
  public readonly code: ErrorCode
  public readonly retryable: boolean
  public readonly statusCode?: number
  public readonly details?: ErrorDetails

  constructor(
    message: string,
    options: {
      code: ErrorCode
      retryable?: boolean
      statusCode?: number
      details?: ErrorDetails
      cause?: unknown
    }
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = new.target.name
    this.code = options.code
    this.retryable = options.retryable ?? false
    this.statusCode = options.statusCode
    this.details = options.details
  }
}

export class ConfigurationError extends PicGoDedupError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, {
      code: 'CONFIGURATION_ERROR',
      retryable: false,
      details
    })
  }
}

export class UnsupportedImageInputError extends PicGoDedupError {
  constructor(message: string, details?: ErrorDetails) {
    super(message, {
      code: 'UNSUPPORTED_IMAGE_INPUT',
      retryable: false,
      details
    })
  }
}

export class GitHubApiError extends PicGoDedupError {
  public readonly endpoint?: string

  constructor(
    message: string,
    options: {
      code?: ErrorCode
      statusCode?: number
      endpoint?: string
      retryable?: boolean
      details?: ErrorDetails
      cause?: unknown
    } = {}
  ) {
    super(message, {
      code: options.code ?? 'GITHUB_API_ERROR',
      statusCode: options.statusCode,
      retryable: options.retryable ?? false,
      details: options.details,
      cause: options.cause
    })
    this.endpoint = options.endpoint
  }
}

export class AuthenticationError extends GitHubApiError {
  constructor(message: string, statusCode = 401, endpoint?: string, details?: ErrorDetails) {
    super(message, {
      code: 'AUTHENTICATION_ERROR',
      statusCode,
      endpoint,
      retryable: false,
      details
    })
  }
}

export class RepositoryNotFoundError extends GitHubApiError {
  constructor(owner: string, repo: string, endpoint?: string) {
    super(
      `GitHub repository "${owner}/${repo}" was not found or the token does not have access to it. Verify the Repository Owner, Repository Name, and token permissions.`,
      {
        code: 'REPOSITORY_NOT_FOUND',
        statusCode: 404,
        endpoint,
        retryable: false,
        details: { owner, repo }
      }
    )
  }
}

export class BranchNotFoundError extends GitHubApiError {
  constructor(owner: string, repo: string, branch: string, endpoint?: string) {
    super(
      `Branch "${branch}" was not found in repository "${owner}/${repo}". Create the branch first or update the Branch setting.`,
      {
        code: 'BRANCH_NOT_FOUND',
        statusCode: 404,
        endpoint,
        retryable: false,
        details: { owner, repo, branch }
      }
    )
  }
}

export class BucketNotFoundError extends GitHubApiError {
  constructor(provider: string, bucket: string, region: string, endpoint?: string) {
    super(
      `${provider} bucket "${bucket}" was not found in region "${region}". Verify your Bucket, Region/Area, and Endpoint settings.`,
      {
        code: 'BUCKET_NOT_FOUND',
        statusCode: 404,
        endpoint,
        retryable: false,
        details: { provider, bucket, region }
      }
    )
  }
}

export class RateLimitError extends GitHubApiError {
  public readonly resetAt?: Date
  public readonly retryAfterSeconds?: number
  public readonly remaining?: number

  constructor(
    message: string,
    options: {
      statusCode?: number
      endpoint?: string
      resetAt?: Date
      retryAfterSeconds?: number
      remaining?: number
      details?: ErrorDetails
    } = {}
  ) {
    super(message, {
      code: 'RATE_LIMIT_ERROR',
      statusCode: options.statusCode ?? 403,
      endpoint: options.endpoint,
      retryable: true,
      details: {
        ...options.details,
        resetAt: options.resetAt?.toISOString(),
        retryAfterSeconds: options.retryAfterSeconds,
        remaining: options.remaining
      }
    })
    this.resetAt = options.resetAt
    this.retryAfterSeconds = options.retryAfterSeconds
    this.remaining = options.remaining
  }
}

export class ConflictError extends GitHubApiError {
  constructor(message: string, statusCode: number, endpoint?: string, details?: ErrorDetails) {
    super(message, {
      code: 'CONFLICT_ERROR',
      statusCode,
      endpoint,
      retryable: true,
      details
    })
  }
}

export class NetworkTimeoutError extends GitHubApiError {
  constructor(message: string, endpoint?: string, cause?: unknown) {
    super(message, {
      code: 'NETWORK_TIMEOUT',
      endpoint,
      retryable: true,
      cause
    })
  }
}

export class CorruptedIndexError extends PicGoDedupError {
  public readonly indexPath: string

  constructor(indexPath: string, reason: string, cause?: unknown) {
    super(
      `Remote hash index "${indexPath}" is invalid or corrupted: ${reason}. Repair or remove the corrupted index file before uploading to avoid data loss.`,
      {
        code: 'CORRUPTED_INDEX',
        retryable: false,
        details: { indexPath, reason },
        cause
      }
    )
    this.indexPath = indexPath
  }
}

export class ImageUploadError extends PicGoDedupError {
  public readonly targetPath: string

  constructor(targetPath: string, message: string, cause?: unknown, statusCode?: number) {
    super(`Failed to upload image to "${targetPath}": ${message}`, {
      code: 'IMAGE_UPLOAD_ERROR',
      retryable: false,
      statusCode,
      details: { targetPath },
      cause
    })
    this.targetPath = targetPath
  }
}

export class IndexUpdateError extends PicGoDedupError {
  public readonly indexPath: string
  public readonly uploadedEntries: Array<{ sha256: string; path: string; url: string }>
  public readonly queuedForRecovery: boolean

  constructor(
    indexPath: string,
    message: string,
    options: {
      uploadedEntries: Array<{ sha256: string; path: string; url: string }>
      queuedForRecovery: boolean
      cause?: unknown
      statusCode?: number
    }
  ) {
    const recoveryNote = options.queuedForRecovery
      ? ' The uploaded image(s) were saved to the local recovery queue and will be indexed automatically on the next upload.'
      : ''
    super(`Failed to update remote hash index "${indexPath}": ${message}.${recoveryNote}`, {
      code: 'INDEX_UPDATE_ERROR',
      retryable: false,
      statusCode: options.statusCode,
      details: {
        indexPath,
        uploadedEntries: options.uploadedEntries,
        queuedForRecovery: options.queuedForRecovery
      },
      cause: options.cause
    })
    this.indexPath = indexPath
    this.uploadedEntries = options.uploadedEntries
    this.queuedForRecovery = options.queuedForRecovery
  }
}
