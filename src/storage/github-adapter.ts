import { FetchLike, GitHubClient } from '../github/client'
import { GitHubContentsService } from '../github/contents'
import { GitHubRepositoryService, RepoRef } from '../github/repository'
import { buildImageUrl, normalizeRepoPath } from '../utils/naming'
import {
  StorageAdapter,
  StorageGetTextResult,
  StorageObjectMeta,
  StoragePutObjectParams,
  StoragePutObjectResult
} from './types'

export interface GitHubStorageConfig {
  token: string
  owner: string
  repo: string
  branch: string
  cdnPrefix?: string
  timeoutMs: number
  apiBaseUrl: string
}

export class GitHubStorageAdapter implements StorageAdapter {
  public readonly kind = 'github' as const
  public readonly cacheNamespace: string

  private readonly config: GitHubStorageConfig
  private readonly ref: RepoRef
  private readonly contentsService: GitHubContentsService

  constructor(config: GitHubStorageConfig, fetchImpl?: FetchLike) {
    this.config = config
    this.ref = {
      owner: config.owner,
      repo: config.repo,
      branch: config.branch
    }
    this.cacheNamespace = `github:${config.owner}/${config.repo}@${config.branch}`

    const client = new GitHubClient({
      token: config.token,
      apiBaseUrl: config.apiBaseUrl,
      timeoutMs: config.timeoutMs,
      fetchImpl
    })
    const repoService = new GitHubRepositoryService(client)
    this.contentsService = new GitHubContentsService(client, repoService)
  }

  public async getTextFile(
    filePath: string,
    options: { etag?: string } = {}
  ): Promise<StorageGetTextResult> {
    const res = await this.contentsService.getTextFile(this.ref, filePath, options)
    if (res.status === 'found') {
      return {
        status: 'found',
        content: res.content,
        versionToken: res.sha,
        size: res.size,
        etag: res.etag
      }
    }
    return res
  }

  public async putObject(params: StoragePutObjectParams): Promise<StoragePutObjectResult> {
    const res = await this.contentsService.putFile(this.ref, {
      path: params.path,
      content: params.content,
      message: params.message ?? `chore(picgo): upload ${normalizeRepoPath(params.path)}`,
      sha: params.expectedVersion
    })
    return {
      path: res.path,
      versionToken: res.sha,
      etag: `"${res.sha}"`
    }
  }

  public async verifyObjectExists(filePath: string): Promise<boolean> {
    return this.contentsService.verifyFileExists(this.ref, filePath)
  }

  public async getObjectMeta(filePath: string): Promise<StorageObjectMeta | null> {
    const meta = await this.contentsService.getFileBlobMeta(this.ref, filePath)
    if (!meta) {
      return null
    }
    return {
      path: meta.path,
      size: meta.size,
      gitBlobSha1: meta.sha
    }
  }

  public isSameContent(
    meta: StorageObjectMeta,
    localBuffer: Buffer,
    _localSha256: string,
    localGitBlobSha1: string
  ): boolean {
    return meta.gitBlobSha1 === localGitBlobSha1 && meta.size === localBuffer.byteLength
  }

  public buildPublicUrl(filePath: string): string {
    return buildImageUrl(this.config, filePath)
  }
}
