import {
  AuthenticationError,
  ConflictError,
  GitHubApiError,
  NetworkTimeoutError,
  RateLimitError
} from '../utils/errors'

export type FetchLike = typeof fetch

export interface GitHubClientOptions {
  token: string
  apiBaseUrl?: string
  timeoutMs?: number
  userAgent?: string
  fetchImpl?: FetchLike
}

export interface GitHubRequestOptions {
  method?: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'DELETE'
  headers?: Record<string, string>
  body?: unknown
  timeoutMs?: number
  allowNotFound?: boolean
  allowNotModified?: boolean
}

export interface GitHubResponse<T = unknown> {
  status: number
  headers: Headers
  data: T
}

interface GitHubErrorBody {
  message?: string
  documentation_url?: string
  errors?: Array<{
    resource?: string
    field?: string
    code?: string
    message?: string
  }>
}

function parseHeaderInt(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name)
  if (!raw) {
    return undefined
  }
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false
  }
  return (
    err.name === 'AbortError' ||
    err.name === 'TimeoutError' ||
    err.message.toLowerCase().includes('timeout') ||
    err.message.toLowerCase().includes('aborted')
  )
}

export class GitHubClient {
  private readonly token: string
  private readonly apiBaseUrl: string
  private readonly timeoutMs: number
  private readonly userAgent: string
  private readonly fetchImpl: FetchLike

  constructor(options: GitHubClientOptions) {
    this.token = options.token
    this.apiBaseUrl = (options.apiBaseUrl ?? 'https://api.github.com').replace(/\/+$/, '')
    this.timeoutMs = options.timeoutMs ?? 15000
    this.userAgent = options.userAgent ?? 'picgo-plugin-hash-deduplication/1.0.0'
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
  }

  public async request<T = unknown>(
    endpoint: string,
    options: GitHubRequestOptions = {}
  ): Promise<GitHubResponse<T>> {
    const method = options.method ?? 'GET'
    const normalizedEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`
    const url = `${this.apiBaseUrl}${normalizedEndpoint}`
    const timeoutMs = options.timeoutMs ?? this.timeoutMs

    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': this.userAgent,
      ...options.headers
    }

    let serializedBody: string | undefined
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      serializedBody = JSON.stringify(options.body)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => {
      controller.abort()
    }, timeoutMs)

    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: serializedBody,
        signal: controller.signal
      })
    } catch (err) {
      if (isAbortOrTimeoutError(err)) {
        throw new NetworkTimeoutError(
          `GitHub API request timed out after ${timeoutMs}ms (${method} ${normalizedEndpoint}). Check your network connection or proxy settings.`,
          normalizedEndpoint,
          err
        )
      }
      throw new NetworkTimeoutError(
        `Network error while calling GitHub API (${method} ${normalizedEndpoint}): ${
          err instanceof Error ? err.message : String(err)
        }`,
        normalizedEndpoint,
        err
      )
    } finally {
      clearTimeout(timer)
    }

    if (response.status === 304 && options.allowNotModified) {
      return {
        status: 304,
        headers: response.headers,
        data: undefined as T
      }
    }

    if (response.status === 404 && options.allowNotFound) {
      return {
        status: 404,
        headers: response.headers,
        data: undefined as T
      }
    }

    if (response.ok) {
      if (method === 'HEAD' || response.status === 204) {
        return {
          status: response.status,
          headers: response.headers,
          data: undefined as T
        }
      }
      const text = await response.text()
      const data = text.length > 0 ? (JSON.parse(text) as T) : (undefined as T)
      return {
        status: response.status,
        headers: response.headers,
        data
      }
    }

    throw await this.buildApiError(response, method, normalizedEndpoint)
  }

  private async buildApiError(
    response: Response,
    method: string,
    endpoint: string
  ): Promise<GitHubApiError> {
    let body: GitHubErrorBody | undefined
    let rawText = ''
    try {
      rawText = await response.text()
      if (rawText.trim().startsWith('{')) {
        body = JSON.parse(rawText) as GitHubErrorBody
      }
    } catch {
      // Non-JSON error response body.
    }

    const message = body?.message || rawText || response.statusText || `HTTP ${response.status}`
    const status = response.status
    const remaining = parseHeaderInt(response.headers, 'x-ratelimit-remaining')
    const resetEpoch = parseHeaderInt(response.headers, 'x-ratelimit-reset')
    const retryAfterSeconds = parseHeaderInt(response.headers, 'retry-after')
    const resetAt = resetEpoch !== undefined ? new Date(resetEpoch * 1000) : undefined

    if (status === 401) {
      return new AuthenticationError(
        `GitHub authentication failed (401): ${message}. Verify that your Personal Access Token is valid and has not expired.`,
        401,
        endpoint
      )
    }

    if (status === 429) {
      const waitHint =
        retryAfterSeconds !== undefined
          ? ` Retry after ${retryAfterSeconds}s.`
          : resetAt
            ? ` Rate limit resets at ${resetAt.toISOString()}.`
            : ''
      return new RateLimitError(`GitHub API rate limit exceeded (429): ${message}.${waitHint}`, {
        statusCode: 429,
        endpoint,
        resetAt,
        retryAfterSeconds,
        remaining
      })
    }

    if (status === 403) {
      const isTooLarge = body?.errors?.some((item) => item.code === 'too_large') ?? false
      if (isTooLarge) {
        return new GitHubApiError(`GitHub Contents API file exceeds 1 MB limit (${endpoint}).`, {
          statusCode: 403,
          endpoint,
          retryable: false,
          details: { reason: 'too_large' }
        })
      }

      const lowerMsg = message.toLowerCase()
      const isRateLimit =
        remaining === 0 ||
        retryAfterSeconds !== undefined ||
        lowerMsg.includes('rate limit') ||
        lowerMsg.includes('secondary rate limit') ||
        lowerMsg.includes('abuse')

      if (isRateLimit) {
        const waitHint =
          retryAfterSeconds !== undefined
            ? ` Retry after ${retryAfterSeconds}s.`
            : resetAt
              ? ` Rate limit resets at ${resetAt.toISOString()}.`
              : ''
        return new RateLimitError(`GitHub API rate limit exceeded (403): ${message}.${waitHint}`, {
          statusCode: 403,
          endpoint,
          resetAt,
          retryAfterSeconds,
          remaining
        })
      }

      return new AuthenticationError(
        `GitHub API permission denied (403): ${message}. Ensure your token has Contents read/write access to the target repository.`,
        403,
        endpoint
      )
    }

    if (status === 409 || status === 422) {
      return new ConflictError(
        `GitHub API conflict (${status}) on ${method} ${endpoint}: ${message}`,
        status,
        endpoint,
        {
          githubMessage: message,
          errors: body?.errors
        }
      )
    }

    const retryable = status >= 500 && status < 600
    return new GitHubApiError(
      `GitHub API error (${status}) on ${method} ${endpoint}: ${message}`,
      {
        statusCode: status,
        endpoint,
        retryable,
        details: {
          githubMessage: message,
          errors: body?.errors
        }
      }
    )
  }
}
