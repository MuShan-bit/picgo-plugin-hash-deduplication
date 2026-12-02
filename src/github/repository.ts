import { BranchNotFoundError, RepositoryNotFoundError } from '../utils/errors'
import { GitHubClient } from './client'

export interface RepoRef {
  owner: string
  repo: string
  branch: string
}

/**
 * Verifies repository and branch existence and raises specific, actionable errors
 * instead of ambiguous HTTP 404 responses.
 */
export class GitHubRepositoryService {
  private readonly verifiedTargets = new Set<string>()

  constructor(private readonly client: GitHubClient) {}

  private targetKey(ref: RepoRef): string {
    return `${ref.owner}/${ref.repo}@${ref.branch}`
  }

  public async ensureRepositoryAndBranchExist(ref: RepoRef, force = false): Promise<void> {
    const key = this.targetKey(ref)
    if (!force && this.verifiedTargets.has(key)) {
      return
    }

    const encodedOwner = encodeURIComponent(ref.owner)
    const encodedRepo = encodeURIComponent(ref.repo)
    const encodedBranch = encodeURIComponent(ref.branch)

    const repoEndpoint = `/repos/${encodedOwner}/${encodedRepo}`
    const repoRes = await this.client.request(repoEndpoint, {
      method: 'GET',
      allowNotFound: true
    })

    if (repoRes.status === 404) {
      this.verifiedTargets.delete(key)
      throw new RepositoryNotFoundError(ref.owner, ref.repo, repoEndpoint)
    }

    const branchEndpoint = `/repos/${encodedOwner}/${encodedRepo}/branches/${encodedBranch}`
    const branchRes = await this.client.request(branchEndpoint, {
      method: 'GET',
      allowNotFound: true
    })

    if (branchRes.status === 404) {
      this.verifiedTargets.delete(key)
      throw new BranchNotFoundError(ref.owner, ref.repo, ref.branch, branchEndpoint)
    }

    this.verifiedTargets.add(key)
  }

  public clearCache(): void {
    this.verifiedTargets.clear()
  }
}
