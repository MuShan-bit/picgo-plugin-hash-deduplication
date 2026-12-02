import crypto from 'node:crypto'
import type { FetchLike } from '../../src/github/client'

export interface StoredObject {
  content: Buffer
  contentType: string
  etag: string
  metadata: Record<string, string>
}

export interface RecordedStorageRequest {
  method: string
  url: string
  host: string
  pathname: string
  headers: Record<string, string>
  body?: Buffer
}

export interface MockObjectStorageOptions {
  provider: 'aliyun-oss' | 'tencent-cos'
  expectedHost: string
  bucketExists?: boolean
  authValidator?: (req: RecordedStorageRequest) => boolean
  initialObjects?: Record<
    string,
    { content: Buffer | string; contentType?: string; metadata?: Record<string, string> }
  >
  interceptor?: (
    req: RecordedStorageRequest,
    server: MockObjectStorageServer
  ) => Promise<Response | null | undefined> | Response | null | undefined
}

function xmlError(code: string, message: string, status: number): Response {
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`,
    {
      status,
      headers: { 'content-type': 'application/xml' }
    }
  )
}

function stripQuotes(val?: string): string | undefined {
  if (!val) {
    return undefined
  }
  return val.trim().replace(/^W\//i, '').replace(/^"+|"+$/g, '').toLowerCase()
}

export class MockObjectStorageServer {
  public readonly provider: 'aliyun-oss' | 'tencent-cos'
  public readonly expectedHost: string
  public bucketExists: boolean
  public authValidator?: (req: RecordedStorageRequest) => boolean
  public interceptor?: MockObjectStorageOptions['interceptor']
  public readonly objects = new Map<string, StoredObject>()
  public readonly requests: RecordedStorageRequest[] = []

  constructor(options: MockObjectStorageOptions) {
    this.provider = options.provider
    this.expectedHost = options.expectedHost
    this.bucketExists = options.bucketExists ?? true
    this.authValidator = options.authValidator
    this.interceptor = options.interceptor

    if (options.initialObjects) {
      for (const [key, item] of Object.entries(options.initialObjects)) {
        this.setObject(key, item.content, item.contentType, item.metadata)
      }
    }
  }

  public setObject(
    objectKey: string,
    content: Buffer | string,
    contentType = 'application/octet-stream',
    metadata: Record<string, string> = {}
  ): StoredObject {
    const normalized = objectKey.replace(/^\/+/, '')
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const md5 = crypto.createHash('md5').update(buf).digest('hex')
    const stored: StoredObject = {
      content: buf,
      contentType,
      etag: `"${md5}"`,
      metadata: { ...metadata }
    }
    this.objects.set(normalized, stored)
    return stored
  }

  public getObject(objectKey: string): StoredObject | undefined {
    return this.objects.get(objectKey.replace(/^\/+/, ''))
  }

  public getObjectText(objectKey: string): string | undefined {
    return this.getObject(objectKey)?.content.toString('utf8')
  }

  public deleteObject(objectKey: string): void {
    this.objects.delete(objectKey.replace(/^\/+/, ''))
  }

  public countRequests(method: string, pathIncludes: string): number {
    return this.requests.filter(
      (r) => r.method === method && r.pathname.includes(pathIncludes)
    ).length
  }

  public createFetch(): FetchLike {
    const metaPrefix = this.provider === 'aliyun-oss' ? 'x-oss-meta-' : 'x-cos-meta-'

    return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const parsedUrl = new URL(urlStr)
      const method = (init?.method ?? 'GET').toUpperCase()
      const headersObj: Record<string, string> = {}

      if (init?.headers) {
        const h = new Headers(init.headers)
        h.forEach((v, k) => {
          headersObj[k.toLowerCase()] = v
        })
      }

      let bodyBuf: Buffer | undefined
      if (init?.body instanceof Uint8Array) {
        bodyBuf = Buffer.from(init.body)
      } else if (typeof init?.body === 'string') {
        bodyBuf = Buffer.from(init.body, 'utf8')
      }

      const recorded: RecordedStorageRequest = {
        method,
        url: urlStr,
        host: parsedUrl.host,
        pathname: parsedUrl.pathname,
        headers: headersObj,
        body: bodyBuf
      }
      this.requests.push(recorded)

      if (this.interceptor) {
        const override = await this.interceptor(recorded, this)
        if (override) {
          return override
        }
      }

      if (parsedUrl.host !== this.expectedHost || !this.bucketExists) {
        return xmlError('NoSuchBucket', 'The specified bucket does not exist.', 404)
      }

      const authHeader = headersObj['authorization'] ?? ''
      if (this.provider === 'aliyun-oss' && !authHeader.startsWith('OSS ')) {
        return xmlError('AccessDenied', 'Missing OSS authorization header.', 403)
      }
      if (this.provider === 'tencent-cos' && !authHeader.includes('q-sign-algorithm=sha1')) {
        return xmlError('AccessDenied', 'Missing COS authorization header.', 403)
      }
      if (this.authValidator && !this.authValidator(recorded)) {
        return xmlError('SignatureDoesNotMatch', 'The request signature does not match.', 403)
      }

      const objectKey = parsedUrl.pathname
        .replace(/^\/+/, '')
        .split('/')
        .map((seg) => decodeURIComponent(seg))
        .join('/')

      if (method === 'GET' || method === 'HEAD') {
        const existing = this.objects.get(objectKey)
        if (!existing) {
          return method === 'HEAD'
            ? new Response(null, { status: 404 })
            : xmlError('NoSuchKey', 'The specified key does not exist.', 404)
        }

        const ifNoneMatch = stripQuotes(headersObj['if-none-match'])
        if (method === 'GET' && ifNoneMatch && ifNoneMatch === stripQuotes(existing.etag)) {
          return new Response(null, {
            status: 304,
            headers: { etag: existing.etag }
          })
        }

        const respHeaders: Record<string, string> = {
          etag: existing.etag,
          'content-type': existing.contentType,
          'content-length': String(existing.content.byteLength)
        }
        for (const [mk, mv] of Object.entries(existing.metadata)) {
          respHeaders[`${metaPrefix}${mk.toLowerCase()}`] = mv
        }

        return new Response(method === 'HEAD' ? null : new Uint8Array(existing.content), {
          status: 200,
          headers: respHeaders
        })
      }

      if (method === 'PUT') {
        const existing = this.objects.get(objectKey)

        // Aliyun OSS x-oss-forbid-overwrite: true
        if (
          this.provider === 'aliyun-oss' &&
          headersObj['x-oss-forbid-overwrite']?.toLowerCase() === 'true' &&
          existing
        ) {
          return xmlError('FileAlreadyExists', 'The object already exists.', 409)
        }

        // COS / standard If-None-Match: *
        if (headersObj['if-none-match'] === '*' && existing) {
          return xmlError('PreconditionFailed', 'At least one pre-condition failed.', 412)
        }

        // Conditional update via If-Match
        if (headersObj['if-match']) {
          const expected = stripQuotes(headersObj['if-match'])
          const actual = stripQuotes(existing?.etag)
          if (!existing || expected !== actual) {
            return xmlError('PreconditionFailed', 'ETag mismatch.', 412)
          }
        }

        const metadata: Record<string, string> = {}
        for (const [hk, hv] of Object.entries(headersObj)) {
          if (hk.startsWith(metaPrefix)) {
            metadata[hk.slice(metaPrefix.length)] = hv
          }
        }

        const stored = this.setObject(
          objectKey,
          bodyBuf ?? Buffer.alloc(0),
          headersObj['content-type'] ?? 'application/octet-stream',
          metadata
        )

        return new Response(null, {
          status: 200,
          headers: {
            etag: stored.etag
          }
        })
      }

      return xmlError('MethodNotAllowed', 'Method not allowed.', 405)
    }
  }
}
