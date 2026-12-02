import crypto from 'node:crypto'
import { calculateGitBlobSha1 } from '../../src/hash/sha256'
import { FetchLike } from '../../src/github/client'

export interface StoredFile {
  content: Buffer
  sha: string
  etag: string
}

export interface RecordedRequest {
  method: string
  url: string
  pathname: string
  headers: Record<string, string>
  body?: unknown
}

export interface MockGitHubOptions {
  owner?: string
  repo?: string
  branch?: string
  validToken?: string
  repoExists?: boolean
  branchExists?: boolean
  initialFiles?: Record<string, Buffer | string>
  /** Optional hook executed before default handling; return a Response to override */
  interceptor?: (
    req: RecordedRequest,
    server: MockGitHubServer
  ) => Promise<Response | null | undefined> | Response | null | undefined
}

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...extraHeaders
    }
  })
}

export class MockGitHubServer {
  public readonly owner: string
  public readonly repo: string
  public readonly branch: string
  public validToken: string
  public repoExists: boolean
  public branchExists: boolean
  public readonly files = new Map<string, StoredFile>()
  public readonly requests: RecordedRequest[] = []
  public interceptor?: MockGitHubOptions['interceptor']
  private commitCounter = 0

  constructor(options: MockGitHubOptions = {}) {
    this.owner = options.owner ?? 'test-owner'
    this.repo = options.repo ?? 'test-images'
    this.branch = options.branch ?? 'main'
    this.validToken = options.validToken ?? 'ghp_valid_test_token'
    this.repoExists = options.repoExists ?? true
    this.branchExists = options.branchExists ?? true
    this.interceptor = options.interceptor

    if (options.initialFiles) {
      for (const [filePath, value] of Object.entries(options.initialFiles)) {
        this.setFile(filePath, Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8'))
      }
    }
  }

  public setFile(filePath: string, content: Buffer | string): StoredFile {
    const normalized = filePath.replace(/^\/+/, '')
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const sha = calculateGitBlobSha1(buf)
    const stored: StoredFile = {
      content: buf,
      sha,
      etag: `"${sha}"`
    }
    this.files.set(normalized, stored)
    return stored
  }

  public deleteFile(filePath: string): void {
    this.files.delete(filePath.replace(/^\/+/, ''))
  }

  public getFile(filePath: string): StoredFile | undefined {
    return this.files.get(filePath.replace(/^\/+/, ''))
  }

  public getFileText(filePath: string): string | undefined {
    return this.getFile(filePath)?.content.toString('utf8')
  }

  public countRequests(method: string, pathIncludes: string): number {
    return this.requests.filter(
      (req) => req.method === method && req.pathname.includes(pathIncludes)
    ).length
  }

  public createFetch(): FetchLike {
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

      let parsedBody: unknown
      if (typeof init?.body === 'string' && init.body.length > 0) {
        try {
          parsedBody = JSON.parse(init.body)
        } catch {
          parsedBody = init.body
        }
      }

      const recorded: RecordedRequest = {
        method,
        url: urlStr,
        pathname: parsedUrl.pathname,
        headers: headersObj,
        body: parsedBody
      }
      this.requests.push(recorded)

      if (init?.signal?.aborted) {
        const abortErr = new Error('The operation was aborted')
        abortErr.name = 'AbortError'
        throw abortErr
      }

      if (this.interceptor) {
        const custom = await this.interceptor(recorded, this)
        if (custom) {
          return custom
        }
      }

      // Token check
      const auth = headersObj['authorization'] ?? ''
      if (auth !== `Bearer ${this.validToken}` && auth !== `token ${this.validToken}`) {
        return jsonResponse({ message: 'Bad credentials' }, 401)
      }

      const repoPrefix = `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`
      if (!parsedUrl.pathname.startsWith(repoPrefix)) {
        return jsonResponse({ message: 'Not Found' }, 404)
      }

      if (!this.repoExists) {
        return jsonResponse({ message: 'Not Found' }, 404)
      }

      // GET /repos/{owner}/{repo}
      if (parsedUrl.pathname === repoPrefix && method === 'GET') {
        return jsonResponse({ full_name: `${this.owner}/${this.repo}` }, 200)
      }

      // GET /repos/{owner}/{repo}/branches/{branch}
      const branchPrefix = `${repoPrefix}/branches/`
      if (parsedUrl.pathname.startsWith(branchPrefix) && method === 'GET') {
        const requestedBranch = decodeURIComponent(parsedUrl.pathname.slice(branchPrefix.length))
        if (!this.branchExists || requestedBranch !== this.branch) {
          return jsonResponse({ message: 'Branch not found' }, 404)
        }
        return jsonResponse({ name: this.branch }, 200)
      }

      // Git Trees API: GET /repos/{owner}/{repo}/git/trees/{spec}
      const treesPrefix = `${repoPrefix}/git/trees/`
      if (parsedUrl.pathname.startsWith(treesPrefix) && method === 'GET') {
        if (!this.branchExists) {
          return jsonResponse({ message: 'Not Found' }, 404)
        }
        const spec = decodeURIComponent(parsedUrl.pathname.slice(treesPrefix.length))
        const colonIdx = spec.indexOf(':')
        const branchName = colonIdx >= 0 ? spec.slice(0, colonIdx) : spec
        const dirPath = colonIdx >= 0 ? spec.slice(colonIdx + 1).replace(/^\/+|\/+$/g, '') : ''

        if (branchName !== this.branch) {
          return jsonResponse({ message: 'Not Found' }, 404)
        }

        const treeEntries: Array<{
          path: string
          mode: string
          type: 'blob'
          sha: string
          size: number
        }> = []

        for (const [filePath, stored] of this.files.entries()) {
          if (!dirPath) {
            if (!filePath.includes('/')) {
              treeEntries.push({
                path: filePath,
                mode: '100644',
                type: 'blob',
                sha: stored.sha,
                size: stored.content.byteLength
              })
            }
          } else if (filePath.startsWith(`${dirPath}/`)) {
            const rest = filePath.slice(dirPath.length + 1)
            if (!rest.includes('/')) {
              treeEntries.push({
                path: rest,
                mode: '100644',
                type: 'blob',
                sha: stored.sha,
                size: stored.content.byteLength
              })
            }
          }
        }

        if (dirPath && treeEntries.length === 0) {
          return jsonResponse({ message: 'Not Found' }, 404)
        }

        return jsonResponse({
          sha: crypto.createHash('sha1').update(spec).digest('hex'),
          tree: treeEntries,
          truncated: false
        })
      }

      // Git Blobs API: GET /repos/{owner}/{repo}/git/blobs/{sha}
      const blobsPrefix = `${repoPrefix}/git/blobs/`
      if (parsedUrl.pathname.startsWith(blobsPrefix) && method === 'GET') {
        const blobSha = decodeURIComponent(parsedUrl.pathname.slice(blobsPrefix.length))
        for (const stored of this.files.values()) {
          if (stored.sha === blobSha) {
            return jsonResponse({
              sha: stored.sha,
              size: stored.content.byteLength,
              content: stored.content.toString('base64'),
              encoding: 'base64'
            })
          }
        }
        return jsonResponse({ message: 'Not Found' }, 404)
      }

      // Contents API: /repos/{owner}/{repo}/contents/{path}
      const contentsPrefix = `${repoPrefix}/contents/`
      if (parsedUrl.pathname.startsWith(contentsPrefix)) {
        const rawPath = parsedUrl.pathname.slice(contentsPrefix.length)
        const filePath = rawPath
          .split('/')
          .map((seg) => decodeURIComponent(seg))
          .join('/')

        if (method === 'GET' || method === 'HEAD') {
          const ref = parsedUrl.searchParams.get('ref') ?? this.branch
          if (!this.branchExists || ref !== this.branch) {
            return jsonResponse({ message: 'Not Found' }, 404)
          }

          const existing = this.files.get(filePath)
          if (!existing) {
            return jsonResponse({ message: 'Not Found' }, 404)
          }

          if (method === 'HEAD') {
            return new Response(null, {
              status: 200,
              headers: {
                etag: existing.etag,
                'content-length': String(existing.content.byteLength)
              }
            })
          }

          if (headersObj['if-none-match'] && headersObj['if-none-match'] === existing.etag) {
            return new Response(null, {
              status: 304,
              headers: { etag: existing.etag }
            })
          }

          return jsonResponse(
            {
              type: 'file',
              path: filePath,
              sha: existing.sha,
              size: existing.content.byteLength,
              encoding: 'base64',
              content: existing.content.toString('base64')
            },
            200,
            { etag: existing.etag }
          )
        }

        if (method === 'PUT') {
          const body = parsedBody as {
            message?: string
            content?: string
            branch?: string
            sha?: string
          }

          if (!this.branchExists || (body.branch && body.branch !== this.branch)) {
            return jsonResponse({ message: `Branch ${body.branch} not found` }, 404)
          }

          const existing = this.files.get(filePath)
          if (existing) {
            if (!body.sha) {
              return jsonResponse(
                { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' },
                422
              )
            }
            if (body.sha !== existing.sha) {
              return jsonResponse(
                { message: `${filePath} does not match ${body.sha}` },
                409
              )
            }
          } else if (body.sha) {
            return jsonResponse({ message: `${filePath} does not match ${body.sha}` }, 409)
          }

          const contentBuf = Buffer.from(body.content ?? '', 'base64')
          const stored = this.setFile(filePath, contentBuf)
          this.commitCounter++
          const commitSha = crypto
            .createHash('sha1')
            .update(`commit-${this.commitCounter}-${stored.sha}`)
            .digest('hex')

          return jsonResponse(
            {
              content: {
                path: filePath,
                sha: stored.sha,
                size: stored.content.byteLength
              },
              commit: {
                sha: commitSha
              }
            },
            existing ? 200 : 201,
            { etag: stored.etag }
          )
        }
      }

      return jsonResponse({ message: 'Not Found' }, 404)
    }
  }
}
