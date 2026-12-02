import { ConflictError, GitHubApiError, RateLimitError } from '../utils/errors'

export interface RetryOptions {
  maxRetries: number
  baseDelayMs?: number
  maxDelayMs?: number
  maxRateLimitWaitMs?: number
  shouldRetry?: (error: unknown) => boolean
  sleep?: (ms: number) => Promise<void>
  onRetry?: (attempt: number, error: unknown, delayMs: number) => void
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function computeBackoffDelay(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  const exponential = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt))
  const jitter = Math.floor(Math.random() * Math.min(100, exponential * 0.3 + 1))
  return exponential + jitter
}

function isRetryableError(error: unknown, maxRateLimitWaitMs: number): { retry: boolean; customDelayMs?: number } {
  if (error instanceof ConflictError) {
    return { retry: true }
  }

  if (error instanceof RateLimitError) {
    if (
      error.retryAfterSeconds !== undefined &&
      error.retryAfterSeconds >= 0 &&
      error.retryAfterSeconds * 1000 <= maxRateLimitWaitMs
    ) {
      return { retry: true, customDelayMs: error.retryAfterSeconds * 1000 }
    }
    return { retry: false }
  }

  if (error instanceof GitHubApiError && error.retryable) {
    return { retry: true }
  }

  return { retry: false }
}

/**
 * Executes an operation with optimistic concurrency retry handling (409/422 conflicts,
 * transient 5xx responses, and short rate-limit backoff).
 */
export async function withOptimisticRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions
): Promise<T> {
  const maxRetries = Math.max(0, options.maxRetries)
  const baseDelayMs = options.baseDelayMs ?? 150
  const maxDelayMs = options.maxDelayMs ?? 3000
  const maxRateLimitWaitMs = options.maxRateLimitWaitMs ?? 5000
  const sleep = options.sleep ?? defaultSleep

  let lastError: unknown

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await operation(attempt)
    } catch (err) {
      lastError = err
      if (options.shouldRetry && !options.shouldRetry(err)) {
        throw err
      }
      const decision = isRetryableError(err, maxRateLimitWaitMs)
      if (!decision.retry || attempt >= maxRetries) {
        throw err
      }
      const delayMs = decision.customDelayMs ?? computeBackoffDelay(attempt, baseDelayMs, maxDelayMs)
      options.onRetry?.(attempt + 1, err, delayMs)
      if (delayMs > 0) {
        await sleep(delayMs)
      }
    }
  }

  throw lastError
}

/**
 * Lightweight in-process async mutex keyed by repository target to avoid unnecessary
 * same-process races while GitHub SHA-based optimistic locking protects cross-device races.
 */
export class KeyedAsyncMutex {
  private readonly queues = new Map<string, Promise<void>>()

  public async runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => {
      release = resolve
    })
    const chained = previous.then(() => current)
    this.queues.set(key, chained)

    await previous
    try {
      return await task()
    } finally {
      release()
      if (this.queues.get(key) === chained) {
        this.queues.delete(key)
      }
    }
  }
}
