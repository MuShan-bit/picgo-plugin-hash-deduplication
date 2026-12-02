import path from 'node:path'
import { GitHubApiError } from '../utils/errors'
import { encodeRepoPathForUrl, normalizeRepoPath } from '../utils/naming'
import { GitHubClient } from './client'
import { GitHubRepositoryService, RepoRef } from './repository'

interface ContentsFileResponse {
  type: string
  sha: string
  size: number
  path: string
  content?: string
  encoding?: string
}

interface PutContentsResponse {
  content: {
    path: string
    sha: string
    size: number
  }
  commit: {
    sha: string
  }
}

interface GitTreeEntry {
  path: string
  mode: string
  type: 'blob' | 'tree' | 'commit'
  sha: string
  size?: number
}

interface GitTreeResponse {
  sha: string
  tree: GitTreeEntry[]
  truncated?: boolean
}

interface GitBlobResponse {
  sha: string
  size: number
  content: string
  encoding: string
}

export type GetTextFileResult =
  | { status: 'not_modified'; etag?: string }
  | { status: 'not_found' }
  | { status: 'found'; content: string; sha: string; size: number; etag?: string }

export interface FileBlobMeta {
  sha: string
  size: number
  path: string
}

export interface PutFileResult {
  path: string
  sha: string
  commitSha: string
}

export class GitHubContentsService {
  constructor(
    private readonly client: GitHubClient,
    private readonly repositoryService: GitHubRepositoryService
  ) {}

  private contentsEndpoint(ref: RepoRef, filePath: string, includeBranchQuery = false): string {
    const encodedOwner = encodeURIComponent(ref.owner)
    const encodedRepo = encodeURIComponent(ref.repo)
    const encodedPath = encodeRepoPathForUrl(filePath)
    const base = `/repos/${encodedOwner}/${encodedRepo}/contents/${encodedPath}`
    return includeBranchQuery ? `${base}?ref=${encodeURIComponent(ref.branch)}` : base
  }

  /**
   * Reads a UTF-8 text file (such as `.picgo/index.json`) using ETag conditional requests,
   * automatically falling back to the Git Blobs API when the file exceeds GitHub's 1 MB Contents limit.
   */
  public async getTextFile(
    ref: RepoRef,
    filePath: string,
    options: { etag?: string } = {}
  ): Promise<GetTextFileResult> {
    const normalizedPath = normalizeRepoPath(filePath)
    const endpoint = this.contentsEndpoint(ref, normalizedPath, true)
    const headers: Record<string, string> = {}
    if (options.etag) {
      headers['If-None-Match'] = options.etag
    }

    try {
      const response = await this.client.request<ContentsFileResponse>(endpoint, {
        method: 'GET',
        headers,
        allowNotFound: true,
        allowNotModified: true
      })

      if (response.status === 304) {
        return {
          status: 'not_modified',
          etag: response.headers.get('etag') ?? options.etag
        }
      }

      if (response.status === 404) {
        await this.repositoryService.ensureRepositoryAndBranchExist(ref)
        return { status: 'not_found' }
      }

      const data = response.data
      if (!data || data.type !== 'file') {
        throw new GitHubApiError(`Expected "${normalizedPath}" to be a file in GitHub repository.`, {
          endpoint
        })
      }

      let decoded: string
      if (typeof data.content === 'string' && data.encoding === 'base64') {
        decoded = Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8')
      } else {
        // Fallback if GitHub omits inline content for larger blobs
        decoded = await this.getBlobTextBySha(ref, data.sha)
      }

      return {
        status: 'found',
        content: decoded,
        sha: data.sha,
        size: data.size,
        etag: response.headers.get('etag') ?? undefined
      }
    } catch (err) {
      if (err instanceof GitHubApiError && err.details?.reason === 'too_large') {
        const meta = await this.getFileBlobMeta(ref, normalizedPath)
        if (!meta) {
          return { status: 'not_found' }
        }
        const decoded = await this.getBlobTextBySha(ref, meta.sha)
        return {
          status: 'found',
          content: decoded,
          sha: meta.sha,
          size: meta.size
        }
      }
      throw err
    }
  }

  /**
   * Checks whether a file exists in the repository without downloading its binary content.
   * Uses `HEAD /contents/{path}` first, falling back to the Git Trees API for large files.
   */
  public async verifyFileExists(ref: RepoRef, filePath: string): Promise<boolean> {
    const normalizedPath = normalizeRepoPath(filePath)
    const endpoint = this.contentsEndpoint(ref, normalizedPath, true)

    try {
      const response = await this.client.request(endpoint, {
        method: 'HEAD',
        allowNotFound: true
      })
      return response.status >= 200 && response.status < 300
    } catch (err) {
      if (
        err instanceof GitHubApiError &&
        (err.details?.reason === 'too_large' || err.statusCode === 405)
      ) {
        const meta = await this.getFileBlobMeta(ref, normalizedPath)
        return meta !== null
      }
      throw err
    }
  }

  /**
   * Retrieves a file's Git blob SHA-1 and byte size without downloading the file body.
   * Uses the Git Trees API for the parent directory first (works for files of any size),
   * falling back to Contents metadata if the tree is truncated.
   */
  public async getFileBlobMeta(ref: RepoRef, filePath: string): Promise<FileBlobMeta | null> {
    const normalizedPath = normalizeRepoPath(filePath)
    const dir = path.posix.dirname(normalizedPath)
    const baseName = path.posix.basename(normalizedPath)
    const treeSpec = dir && dir !== '.' ? `${ref.branch}:${dir}` : ref.branch
    const encodedOwner = encodeURIComponent(ref.owner)
    const encodedRepo = encodeURIComponent(ref.repo)
    const treeEndpoint = `/repos/${encodedOwner}/${encodedRepo}/git/trees/${encodeURIComponent(
      treeSpec
    )}`

    const treeRes = await this.client.request<GitTreeResponse>(treeEndpoint, {
      method: 'GET',
      allowNotFound: true
    })

    if (treeRes.status === 200 && treeRes.data && Array.isArray(treeRes.data.tree)) {
      const match = treeRes.data.tree.find(
        (entry) => entry.type === 'blob' && entry.path === baseName
      )
      if (match) {
        return {
          sha: match.sha,
          size: match.size ?? 0,
          path: normalizedPath
        }
      }
      if (!treeRes.data.truncated) {
        return null
      }
    }

    // Fallback: Contents API metadata lookup
    const contentsEndpoint = this.contentsEndpoint(ref, normalizedPath, true)
    try {
      const res = await this.client.request<ContentsFileResponse>(contentsEndpoint, {
        method: 'GET',
        allowNotFound: true
      })
      if (res.status === 404) {
        await this.repositoryService.ensureRepositoryAndBranchExist(ref)
        return null
      }
      if (res.data && res.data.type === 'file') {
        return {
          sha: res.data.sha,
          size: res.data.size,
          path: normalizedPath
        }
      }
      return null
    } catch (err) {
      if (err instanceof GitHubApiError && err.details?.reason === 'too_large') {
        // File exists and is > 1MB, but we couldn't inspect its blob SHA from a truncated tree.
        return null
      }
      throw err
    }
  }

  /**
   * Creates or updates a file in the repository via the GitHub Contents API.
   * When updating an existing file, `sha` enforces GitHub's optimistic concurrency control.
   */
  public async putFile(
    ref: RepoRef,
    params: {
      path: string
      content: Buffer
      message: string
      sha?: string
    }
  ): Promise<PutFileResult> {
    const normalizedPath = normalizeRepoPath(params.path)
    const endpoint = this.contentsEndpoint(ref, normalizedPath, false)

    const payload: Record<string, unknown> = {
      message: params.message,
      content: params.content.toString('base64'),
      branch: ref.branch
    }
    if (params.sha) {
      payload.sha = params.sha
    }

    const response = await this.client.request<PutContentsResponse>(endpoint, {
      method: 'PUT',
      body: payload,
      allowNotFound: true
    })

    if (response.status === 404) {
      await this.repositoryService.ensureRepositoryAndBranchExist(ref, true)
      throw new GitHubApiError(
        `GitHub API returned 404 when writing "${normalizedPath}" to ${ref.owner}/${ref.repo}@${ref.branch}.`,
        { statusCode: 404, endpoint }
      )
    }

    return {
      path: response.data.content.path,
      sha: response.data.content.sha,
      commitSha: response.data.commit.sha
    }
  }

  private async getBlobTextBySha(ref: RepoRef, blobSha: string): Promise<string> {
    const encodedOwner = encodeURIComponent(ref.owner)
    const encodedRepo = encodeURIComponent(ref.repo)
    const endpoint = `/repos/${encodedOwner}/${encodedRepo}/git/blobs/${encodeURIComponent(blobSha)}`
    const response = await this.client.request<GitBlobResponse>(endpoint, {
      method: 'GET'
    })
    return Buffer.from(response.data.content.replace(/\s+/g, ''), 'base64').toString('utf8')
  }
}
