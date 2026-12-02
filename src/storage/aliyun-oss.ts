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

export interface AliyunOssStorageConfig {
  accessKeyId: string
  accessKeySecret: string
  bucket: string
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

/**
 * Generates an Aliyun OSS V1 Authorization header (`OSS <AccessKeyId>:<Signature>`).
 */
export function signAliyunOssV1(params: {
  method: string
  accessKeyId: string
  accessKeySecret: string
  bucket: string
  objectKey: string
  contentMd5?: string
  contentType?: string
  date: string
  ossHeaders?: Record<string, string>
}): string {
  const canonicalOssHeaders = Object.entries(params.ossHeaders ?? {})
    .map(([k, v]) => [k.toLowerCase().trim(), v.trim()] as const)
    .filter(([k]) => k.startsWith('x-oss-'))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v}\n`)
    .join('')

  const normalizedKey = normalizeRepoPath(params.objectKey)
  const canonicalResource = `/${params.bucket}/${normalizedKey}`

  const stringToSign = [
    params.method.toUpperCase(),
    params.contentMd5 ?? '',
    params.contentType ?? '',
    params.date,
    `${canonicalOssHeaders}${canonicalResource}`
  ].join('\n')

  const signature = crypto
    .createHmac('sha1', params.accessKeySecret)
    .update(stringToSign, 'utf8')
    .digest('base64')

  return `OSS ${params.accessKeyId}:${signature}`
}

function resolveOssHostAndProtocol(config: AliyunOssStorageConfig): {
  protocol: string
  host: string
} {
  const rawEndpoint = config.endpoint?.trim()
  if (rawEndpoint) {
    const withProtocol = /^https?:\/\//i.test(rawEndpoint)
      ? rawEndpoint
      : `https://${rawEndpoint}`
    const parsed = new URL(withProtocol)
    const bareHost = parsed.host
    const host = bareHost.toLowerCase().startsWith(`${config.bucket.toLowerCase()}.`)
      ? bareHost
      : `${config.bucket}.${bareHost}`
    return {
      protocol: parsed.protocol,
      host
    }
  }

  return {
    protocol: 'https:',
    host: `${config.bucket}.${config.area}.aliyuncs.com`
  }
}

export class AliyunOssStorageAdapter implements StorageAdapter {
  public readonly kind = 'aliyun-oss' as const
  public readonly cacheNamespace: string

  private readonly config: AliyunOssStorageConfig
  private readonly protocol: string
  private readonly host: string
  private readonly fetchImpl: FetchLike
  private readonly now: () => Date

  constructor(
    config: AliyunOssStorageConfig,
    deps: { fetchImpl?: FetchLike; now?: () => Date } = {}
  ) {
    this.config = config
    const resolved = resolveOssHostAndProtocol(config)
    this.protocol = resolved.protocol
    this.host = resolved.host
    this.fetchImpl = deps.fetchImpl ?? globalThis.fetch
    this.now = deps.now ?? (() => new Date())
    this.cacheNamespace = `aliyun-oss:${this.host}`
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
    const date = this.now().toUTCString()
    const contentType = params.contentType ?? ''
    const contentMd5 = params.body
      ? crypto.createHash('md5').update(params.body).digest('base64')
      : ''

    const ossHeaders: Record<string, string> = {}
    const headers: Record<string, string> = {
      Date: date
    }

    if (contentType) {
      headers['Content-Type'] = contentType
    }
    if (contentMd5) {
      headers['Content-MD5'] = contentMd5
    }

    for (const [k, v] of Object.entries(params.extraHeaders ?? {})) {
      headers[k] = v
      if (k.toLowerCase().startsWith('x-oss-')) {
        ossHeaders[k.toLowerCase()] = v
      }
    }

    headers['Authorization'] = signAliyunOssV1({
      method: params.method,
      accessKeyId: this.config.accessKeyId,
      accessKeySecret: this.config.accessKeySecret,
      bucket: this.config.bucket,
      objectKey: normalizedKey,
      contentMd5,
      contentType,
      date,
      ossHeaders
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
          `Aliyun OSS request timed out after ${this.config.timeoutMs}ms (${params.method} /${normalizedKey}).`,
          `/${normalizedKey}`,
          err
        )
      }
      throw new NetworkTimeoutError(
        `Network error while calling Aliyun OSS (${params.method} /${normalizedKey}): ${
          err instanceof Error ? err.message : String(err)
        }`,
        `/${normalizedKey}`,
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
          'Aliyun OSS',
          this.config.bucket,
          this.config.area,
          `/${normalizedKey}`
        )
      }
      if (params.allowNotFound) {
        return response
      }
    }

    if (response.ok) {
      return response
    }

    throw await this.buildError(response, params.method, `/${normalizedKey}`)
  }

  private async buildError(
    response: Response,
    method: string,
    endpoint: string
  ): Promise<GitHubApiError> {
    const xml = method === 'HEAD' ? '' : await response.text().catch(() => '')
    const ossCode = extractXmlTag(xml, 'Code')
    const ossMessage = extractXmlTag(xml, 'Message')
    const detail = ossMessage || ossCode || response.statusText || `HTTP ${response.status}`
    const status = response.status

    if (status === 401 || status === 403) {
      return new AuthenticationError(
        `Aliyun OSS authentication/permission failed (${status}${ossCode ? ` ${ossCode}` : ''}): ${detail}. Verify your AccessKeyId, AccessKeySecret, and bucket permissions.`,
        status,
        endpoint
      )
    }

    if (status === 404 && ossCode === 'NoSuchBucket') {
      return new BucketNotFoundError('Aliyun OSS', this.config.bucket, this.config.area, endpoint)
    }

    if (status === 409 || status === 412) {
      return new ConflictError(
        `Aliyun OSS optimistic concurrency conflict (${status}${ossCode ? ` ${ossCode}` : ''}) on ${method} ${endpoint}: ${detail}`,
        status,
        endpoint,
        { ossCode, ossMessage }
      )
    }

    if (status === 429 || (status === 503 && ossCode?.toLowerCase().includes('qps'))) {
      const retryAfterHeader = response.headers.get('retry-after')
      const retryAfterSeconds = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : undefined
      return new RateLimitError(`Aliyun OSS rate limit exceeded (${status}): ${detail}`, {
        statusCode: status,
        endpoint,
        retryAfterSeconds: Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined
      })
    }

    return new GitHubApiError(
      `Aliyun OSS API error (${status}${ossCode ? ` ${ossCode}` : ''}) on ${method} ${endpoint}: ${detail}`,
      {
        statusCode: status,
        endpoint,
        retryable: status >= 500 && status < 600,
        details: { ossCode, ossMessage }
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
    const versionToken = normalizeEtag(rawEtag) ?? crypto.createHash('md5').update(content).digest('hex')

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
      extraHeaders['x-oss-forbid-overwrite'] = 'true'
    } else if (params.expectedVersion) {
      extraHeaders['If-Match'] = quoteEtag(params.expectedVersion)
    }

    for (const [k, v] of Object.entries(params.metadata ?? {})) {
      extraHeaders[`x-oss-meta-${k.toLowerCase()}`] = v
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
    const sha256 = res.headers.get('x-oss-meta-sha256')?.trim().toLowerCase() || undefined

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
          .replace(/\{bucket\}/g, encodeURIComponent(this.config.bucket))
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
