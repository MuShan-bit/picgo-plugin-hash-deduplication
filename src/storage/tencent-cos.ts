import crypto from 'node:crypto'
import type { FetchLike } from '../github/client'
import {
  AuthenticationError,
  BucketNotFoundError,
  ConflictError,
  GitHubApiError,
  NetworkTimeoutError,
  RateLimitError
} from '../utils/errors'
import { encodeRepoPathForUrl, normalizeRepoPath } from '../utils/naming'
import {
  StorageAdapter,
  StorageGetTextResult,
  StorageObjectMeta,
  StoragePutObjectParams,
  StoragePutObjectResult
} from './types'

export interface TencentCosStorageConfig {
  secretId: string
  secretKey: string
  bucket: string
  appId?: string
  area: string
  endpoint?: string
  cdnPrefix?: string
  options?: string
  timeoutMs: number
}

function normalizeEtag(etag?: string | null): string | undefined {
  if (!etag) {
    return undefined
  }
  return etag.trim().replace(/^W\//i, '').replace(/^"+|"+$/g, '').toLowerCase()
}

function quoteEtag(etag: string): string {
  const clean = etag.trim().replace(/^"+|"+$/g, '')
  return `"${clean}"`
}

function extractXmlTag(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i').exec(xml)
  return match?.[1]?.trim()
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

function cosCamSafeUrlEncode(str: string): string {
  return encodeURIComponent(str)
    .replace(/!/g, '%21')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\*/g, '%2A')
}

function sha1Hex(input: string): string {
  return crypto.createHash('sha1').update(input, 'utf8').digest('hex')
}

function hmacSha1Hex(key: string, data: string): string {
  return crypto.createHmac('sha1', key).update(data, 'utf8').digest('hex')
}

/**
 * Generates a Tencent Cloud COS XML API Authorization header (`q-sign-algorithm=sha1`).
 */
export function signTencentCos(params: {
  method: string
  pathname: string
  headers: Record<string, string>
  query?: Record<string, string>
  secretId: string
  secretKey: string
  nowUnix?: number
  expiresSeconds?: number
}): string {
  const startUnix = params.nowUnix ?? Math.floor(Date.now() / 1000)
  const endUnix = startUnix + (params.expiresSeconds ?? 600)
  const keyTime = `${startUnix};${endUnix}`
  const signKey = hmacSha1Hex(params.secretKey, keyTime)

  const normalizedHeaders = Object.entries(params.headers)
    .map(([k, v]) => [k.toLowerCase().trim(), v.trim()] as const)
    .filter(([, v]) => v.length > 0)
    .sort(([a], [b]) => a.localeCompare(b))

  const headerList = normalizedHeaders.map(([k]) => cosCamSafeUrlEncode(k)).join(';')
  const httpHeaders = normalizedHeaders
    .map(([k, v]) => `${cosCamSafeUrlEncode(k)}=${cosCamSafeUrlEncode(v)}`)
    .join('&')

  const normalizedParams = Object.entries(params.query ?? {})
    .map(([k, v]) => [k.toLowerCase().trim(), v] as const)
    .sort(([a], [b]) => a.localeCompare(b))

  const urlParamList = normalizedParams.map(([k]) => cosCamSafeUrlEncode(k)).join(';')
  const httpParameters = normalizedParams
    .map(([k, v]) => `${cosCamSafeUrlEncode(k)}=${cosCamSafeUrlEncode(v)}`)
    .join('&')

  const decodedPathname = params.pathname.startsWith('/') ? params.pathname : `/${params.pathname}`
  const httpString = `${params.method.toLowerCase()}\n${decodedPathname}\n${httpParameters}\n${httpHeaders}\n`
  const stringToSign = `sha1\n${keyTime}\n${sha1Hex(httpString)}\n`
  const signature = hmacSha1Hex(signKey, stringToSign)

  return [
    'q-sign-algorithm=sha1',
    `q-ak=${params.secretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    `q-header-list=${headerList}`,
    `q-url-param-list=${urlParamList}`,
    `q-signature=${signature}`
  ].join('&')
}

export function resolveCosFullBucket(bucket: string, appId?: string): string {
  const cleanBucket = bucket.trim()
  const cleanAppId = appId?.trim()
  if (cleanAppId && !cleanBucket.endsWith(`-${cleanAppId}`)) {
    return `${cleanBucket}-${cleanAppId}`
  }
  return cleanBucket
}

function resolveCosHostAndProtocol(config: TencentCosStorageConfig): {
  protocol: string
  host: string
  fullBucket: string
} {
  const fullBucket = resolveCosFullBucket(config.bucket, config.appId)
  const rawEndpoint = config.endpoint?.trim()
  if (rawEndpoint) {
    const withProtocol = /^https?:\/\//i.test(rawEndpoint)
      ? rawEndpoint
      : `https://${rawEndpoint}`
    const parsed = new URL(withProtocol)
    const bareHost = parsed.host
    const host = bareHost.toLowerCase().startsWith(`${fullBucket.toLowerCase()}.`)
      ? bareHost
      : `${fullBucket}.${bareHost}`
    return {
      protocol: parsed.protocol,
      host,
      fullBucket
    }
  }

  return {
    protocol: 'https:',
    host: `${fullBucket}.cos.${config.area}.myqcloud.com`,
    fullBucket
  }
}

export class TencentCosStorageAdapter implements StorageAdapter {
  public readonly kind = 'tencent-cos' as const
  public readonly cacheNamespace: string

  private readonly config: TencentCosStorageConfig
  private readonly protocol: string
  private readonly host: string
  private readonly fullBucket: string
  private readonly fetchImpl: FetchLike
  private readonly now: () => Date

  constructor(
    config: TencentCosStorageConfig,
    deps: { fetchImpl?: FetchLike; now?: () => Date } = {}
  ) {
    this.config = config
    const resolved = resolveCosHostAndProtocol(config)
    this.protocol = resolved.protocol
    this.host = resolved.host
    this.fullBucket = resolved.fullBucket
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch
    this.now = deps.now ?? (() => new Date())
    this.cacheNamespace = `tencent-cos:${this.host}`
  }

  private buildRequestUrl(objectKey: string): string {
    return `${this.protocol}//${this.host}/${encodeRepoPathForUrl(objectKey)}`
  }

  private async sendRequest(params: {
    method: 'GET' | 'HEAD' | 'PUT'
    objectKey: string
    body?: Buffer
    contentType?: string
    extraHeaders?: Record<string, string>
    allowNotFound?: boolean
    allowNotModified?: boolean
  }): Promise<Response> {
    const normalizedKey = normalizeRepoPath(params.objectKey)
    const url = this.buildRequestUrl(normalizedKey)
    const pathname = `/${normalizedKey}`

    const headersToSign: Record<string, string> = {
      host: this.host
    }
    const headers: Record<string, string> = {}

    if (params.contentType) {
      headers['Content-Type'] = params.contentType
      headersToSign['content-type'] = params.contentType
    }

    if (params.body) {
      const contentMd5 = crypto.createHash('md5').update(params.body).digest('base64')
      headers['Content-MD5'] = contentMd5
      headersToSign['content-md5'] = contentMd5
    }

    for (const [k, v] of Object.entries(params.extraHeaders ?? {})) {
      headers[k] = v
      const lower = k.toLowerCase()
      if (
        lower.startsWith('x-cos-') ||
        lower === 'if-match' ||
        lower === 'if-none-match'
      ) {
        headersToSign[lower] = v
      }
    }

    headers['Authorization'] = signTencentCos({
      method: params.method,
      pathname,
      headers: headersToSign,
      secretId: this.config.secretId,
      secretKey: this.config.secretKey,
      nowUnix: Math.floor(this.now().getTime() / 1000)
    })

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs)

    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: params.method,
        headers,
        body: params.body ? new Uint8Array(params.body) : undefined,
        signal: controller.signal
      })
    } catch (err) {
      if (isAbortOrTimeoutError(err)) {
        throw new NetworkTimeoutError(
          `Tencent COS request timed out after ${this.config.timeoutMs}ms (${params.method} ${pathname}).`,
          pathname,
          err
        )
      }
      throw new NetworkTimeoutError(
        `Network error while calling Tencent COS (${params.method} ${pathname}): ${
          err instanceof Error ? err.message : String(err)
        }`,
        pathname,
        err
      )
    } finally {
      clearTimeout(timer)
    }

    if (response.status === 304 && params.allowNotModified) {
      return response
    }

    if (response.status === 404) {
      const xml = params.method === 'HEAD' ? '' : await response.text().catch(() => '')
      const code = extractXmlTag(xml, 'Code')
      if (code === 'NoSuchBucket') {
        throw new BucketNotFoundError(
          'Tencent COS',
          this.fullBucket,
          this.config.area,
          pathname
        )
      }
      if (params.allowNotFound) {
        return response
      }
    }

    if (response.ok) {
      return response
    }

    throw await this.buildError(response, params.method, pathname)
  }

  private async buildError(
    response: Response,
    method: string,
    endpoint: string
  ): Promise<GitHubApiError> {
    const xml = method === 'HEAD' ? '' : await response.text().catch(() => '')
    const cosCode = extractXmlTag(xml, 'Code')
    const cosMessage = extractXmlTag(xml, 'Message')
    const detail = cosMessage || cosCode || response.statusText || `HTTP ${response.status}`
    const status = response.status

    if (status === 401 || status === 403) {
      return new AuthenticationError(
        `Tencent COS authentication/permission failed (${status}${cosCode ? ` ${cosCode}` : ''}): ${detail}. Verify your SecretId, SecretKey, and bucket permissions.`,
        status,
        endpoint
      )
    }

    if (status === 404 && cosCode === 'NoSuchBucket') {
      return new BucketNotFoundError('Tencent COS', this.fullBucket, this.config.area, endpoint)
    }

    if (status === 409 || status === 412) {
      return new ConflictError(
        `Tencent COS optimistic concurrency conflict (${status}${cosCode ? ` ${cosCode}` : ''}) on ${method} ${endpoint}: ${detail}`,
        status,
        endpoint,
        { cosCode, cosMessage }
      )
    }

    if (status === 429 || (status === 503 && cosCode?.toLowerCase().includes('slowdown'))) {
      const retryAfterHeader = response.headers.get('retry-after')
      const retryAfterSeconds = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : undefined
      return new RateLimitError(`Tencent COS rate limit exceeded (${status}): ${detail}`, {
        statusCode: status,
        endpoint,
        retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined
      })
    }

    return new GitHubApiError(
      `Tencent COS API error (${status}${cosCode ? ` ${cosCode}` : ''}) on ${method} ${endpoint}: ${detail}`,
      {
        statusCode: status,
        endpoint,
        retryable: status >= 500 && status < 600,
        details: { cosCode, cosMessage }
      }
    )
  }

  public async getTextFile(
    filePath: string,
    options: { etag?: string } = {}
  ): Promise<StorageGetTextResult> {
    const extraHeaders: Record<string, string> = {}
    if (options.etag) {
      extraHeaders['If-None-Match'] = quoteEtag(options.etag)
    }

    const res = await this.sendRequest({
      method: 'GET',
      objectKey: filePath,
      extraHeaders,
      allowNotFound: true,
      allowNotModified: true
    })

    if (res.status === 304) {
      return {
        status: 'not_modified',
        etag: res.headers.get('etag') ?? options.etag
      }
    }

    if (res.status === 404) {
      return { status: 'not_found' }
    }

    const content = await res.text()
    const rawEtag = res.headers.get('etag') ?? ''
    const versionToken =
      normalizeEtag(rawEtag) ?? crypto.createHash('md5').update(content).digest('hex')

    return {
      status: 'found',
      content,
      versionToken,
      size: Buffer.byteLength(content, 'utf8'),
      etag: rawEtag || quoteEtag(versionToken)
    }
  }

  public async putObject(params: StoragePutObjectParams): Promise<StoragePutObjectResult> {
    const normalizedPath = normalizeRepoPath(params.path)
    const extraHeaders: Record<string, string> = {}

    if (params.createOnly) {
      extraHeaders['If-None-Match'] = '*'
    } else if (params.expectedVersion) {
      extraHeaders['If-Match'] = quoteEtag(params.expectedVersion)
    }

    for (const [k, v] of Object.entries(params.metadata ?? {})) {
      extraHeaders[`x-cos-meta-${k.toLowerCase()}`] = v
    }

    const res = await this.sendRequest({
      method: 'PUT',
      objectKey: normalizedPath,
      body: params.content,
      contentType: params.contentType,
      extraHeaders
    })

    const rawEtag = res.headers.get('etag') ?? ''
    const versionToken =
      normalizeEtag(rawEtag) ?? crypto.createHash('md5').update(params.content).digest('hex')

    return {
      path: normalizedPath,
      versionToken,
      etag: rawEtag || quoteEtag(versionToken)
    }
  }

  public async verifyObjectExists(filePath: string): Promise<boolean> {
    const res = await this.sendRequest({
      method: 'HEAD',
      objectKey: filePath,
      allowNotFound: true
    })
    return res.status >= 200 && res.status < 300
  }

  public async getObjectMeta(filePath: string): Promise<StorageObjectMeta | null> {
    const normalizedPath = normalizeRepoPath(filePath)
    const res = await this.sendRequest({
      method: 'HEAD',
      objectKey: normalizedPath,
      allowNotFound: true
    })

    if (res.status === 404) {
      return null
    }

    const sizeHeader = res.headers.get('content-length')
    const parsedSize = sizeHeader ? Number.parseInt(sizeHeader, 10) : 0
    const etag = normalizeEtag(res.headers.get('etag'))
    const sha256 = res.headers.get('x-cos-meta-sha256')?.trim().toLowerCase() || undefined

    return {
      path: normalizedPath,
      size: Number.isFinite(parsedSize) ? parsedSize : 0,
      etag,
      sha256
    }
  }

  public isSameContent(
    meta: StorageObjectMeta,
    localBuffer: Buffer,
    localSha256: string
  ): boolean {
    if (meta.sha256) {
      return meta.sha256 === localSha256.toLowerCase() && meta.size === localBuffer.byteLength
    }
    if (meta.etag && !meta.etag.includes('-')) {
      const localMd5 = crypto.createHash('md5').update(localBuffer).digest('hex')
      return meta.etag === localMd5 && meta.size === localBuffer.byteLength
    }
    return false
  }

  public buildPublicUrl(filePath: string): string {
    const encodedPath = encodeRepoPathForUrl(filePath)
    const suffix = this.config.options?.trim() ?? ''
    const cdn = this.config.cdnPrefix?.trim()

    let baseUrl: string
    if (cdn) {
      if (cdn.includes('{path}')) {
        baseUrl = cdn
          .replace(/\{bucket\}/g, encodeURIComponent(this.fullBucket))
          .replace(/\{area\}/g, encodeURIComponent(this.config.area))
          .replace(/\{path\}/g, encodedPath)
      } else {
        baseUrl = `${cdn.replace(/\/+$/, '')}/${encodedPath}`
      }
    } else {
      baseUrl = `${this.protocol}//${this.host}/${encodedPath}`
    }

    return suffix ? `${baseUrl}${suffix}` : baseUrl
  }
}
