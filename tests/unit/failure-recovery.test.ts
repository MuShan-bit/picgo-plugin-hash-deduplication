import { describe, expect, it } from 'vitest'
import {
  AuthenticationError,
  BranchNotFoundError,
  CorruptedIndexError,
  GitHubDedupUploader,
  IndexCache,
  IndexUpdateError,
  NetworkTimeoutError,
  PendingRecoveryStore,
  RateLimitError,
  RepositoryNotFoundError,
  UnsupportedImageInputError,
  calculateSha256,
  parseAndValidateConfig
} from '../../src/lib'
import { MockGitHubServer } from '../helpers/mock-github'

const PNG_A = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x11, 0x22, 0x33])
const PNG_B = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x44, 0x55, 0x66])

function makeUploader(
  server: MockGitHubServer,
  overrides: Record<string, unknown> = {},
  pendingStore = new PendingRecoveryStore({ enableDiskPersistence: false })
): GitHubDedupUploader {
  const config = parseAndValidateConfig({
    token: 'ghp_valid_test_token',
    owner: 'test-owner',
    repo: 'test-images',
    branch: 'main',
    imageDir: 'images',
    indexPath: '.picgo/index.json',
    namingStrategy: 'hash-ext',
    enableVerification: true,
    retryCount: 2,
    cacheTtlSeconds: 60,
    ...overrides
  })

  return new GitHubDedupUploader(config, {
    fetchImpl: server.createFetch(),
    cache: new IndexCache({ ttlMs: 60_000, enableDiskCache: false }),
    pendingStore,
    sleep: async () => {}
  })
}

describe('Failure Recovery and Error Handling', () => {
  it('queues uploaded image for recovery when image upload succeeds but index update fails, then recovers on next upload', async () => {
    let failIndexPut = true
    const server = new MockGitHubServer({
      interceptor: (req) => {
        if (req.method === 'PUT' && req.pathname.endsWith('/contents/.picgo/index.json') && failIndexPut) {
          return new Response(JSON.stringify({ message: 'Internal Server Error' }), {
            status: 500,
            headers: { 'content-type': 'application/json' }
          })
        }
        return null
      }
    })

    const sharedPendingStore = new PendingRecoveryStore({ enableDiskPersistence: false })
    const uploader = makeUploader(server, { retryCount: 1 }, sharedPendingStore)
    const hashA = calculateSha256(PNG_A)
    const hashB = calculateSha256(PNG_B)

    // First upload: image PUT succeeds, index PUT fails
    let caughtError: unknown
    try {
      await uploader.uploadBatch([{ buffer: PNG_A, fileName: 'a.png', extname: '.png' }])
    } catch (err) {
      caughtError = err
    }

    expect(caughtError).toBeInstanceOf(IndexUpdateError)
    const indexErr = caughtError as IndexUpdateError
    expect(indexErr.queuedForRecovery).toBe(true)
    expect(indexErr.uploadedEntries).toHaveLength(1)
    expect(indexErr.uploadedEntries[0].sha256).toBe(hashA)
    expect(server.getFile(`images/${hashA}.png`)).toBeDefined()
    expect(server.getFile('.picgo/index.json')).toBeUndefined()

    // Now GitHub recovers; uploading another image automatically reconciles the pending entry too!
    failIndexPut = false
    const resB = await uploader.uploadBatch([{ buffer: PNG_B, fileName: 'b.png', extname: '.png' }])
    expect(resB[0].uploaded).toBe(true)

    const finalIndex = JSON.parse(server.getFileText('.picgo/index.json')!)
    expect(finalIndex.images[hashA]).toBeDefined()
    expect(finalIndex.images[hashB]).toBeDefined()
    expect(Object.keys(await uploader.getIndexStore().getPendingEntries())).toHaveLength(0)
  })

  it('throws NetworkTimeoutError on GitHub API timeout and never reports a false dedup hit', async () => {
    const server = new MockGitHubServer({
      interceptor: async () => {
        const err = new Error('The operation was aborted due to timeout')
        err.name = 'AbortError'
        throw err
      }
    })

    const uploader = makeUploader(server, { retryCount: 0 })
    await expect(
      uploader.uploadBatch([{ buffer: PNG_A, fileName: 'timeout.png', extname: '.png' }])
    ).rejects.toThrow(NetworkTimeoutError)
  })

  it('throws RateLimitError with reset metadata on GitHub 403/429 rate limiting', async () => {
    const resetEpoch = Math.floor(Date.now() / 1000) + 3600
    const server = new MockGitHubServer({
      interceptor: () =>
        new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
          status: 403,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(resetEpoch)
          }
        })
    })

    const uploader = makeUploader(server)
    let caught: unknown
    try {
      await uploader.uploadBatch([{ buffer: PNG_A, fileName: 'ratelimit.png', extname: '.png' }])
    } catch (err) {
      caught = err
    }

    expect(caught).toBeInstanceOf(RateLimitError)
    const rlErr = caught as RateLimitError
    expect(rlErr.remaining).toBe(0)
    expect(rlErr.resetAt).toBeInstanceOf(Date)
  })

  it('throws AuthenticationError on invalid GitHub token (401)', async () => {
    const server = new MockGitHubServer({ validToken: 'ghp_real_token' })
    const uploader = makeUploader(server, { token: 'ghp_wrong_token' })

    await expect(
      uploader.uploadBatch([{ buffer: PNG_A, fileName: 'auth.png', extname: '.png' }])
    ).rejects.toThrow(AuthenticationError)
  })

  it('throws RepositoryNotFoundError when repository does not exist', async () => {
    const server = new MockGitHubServer({ repoExists: false })
    const uploader = makeUploader(server)

    await expect(
      uploader.uploadBatch([{ buffer: PNG_A, fileName: 'norepo.png', extname: '.png' }])
    ).rejects.toThrow(RepositoryNotFoundError)
  })

  it('throws BranchNotFoundError when branch does not exist', async () => {
    const server = new MockGitHubServer({ repoExists: true, branchExists: false })
    const uploader = makeUploader(server)

    await expect(
      uploader.uploadBatch([{ buffer: PNG_A, fileName: 'nobranch.png', extname: '.png' }])
    ).rejects.toThrow(BranchNotFoundError)
  })

  it('throws CorruptedIndexError and refuses to overwrite corrupted remote index JSON', async () => {
    const brokenJson = '{ "version": 1, "images": INVALID_JSON }'
    const server = new MockGitHubServer({
      initialFiles: {
        '.picgo/index.json': brokenJson
      }
    })
    const uploader = makeUploader(server)

    await expect(
      uploader.uploadBatch([{ buffer: PNG_A, fileName: 'corrupt.png', extname: '.png' }])
    ).rejects.toThrow(CorruptedIndexError)

    // Corrupted remote index must NOT be overwritten or destroyed
    expect(server.getFileText('.picgo/index.json')).toBe(brokenJson)
    expect(server.countRequests('PUT', '/contents/')).toBe(0)
  })

  it('rejects schema-invalid remote index (bad version or invalid hash key)', async () => {
    const badSchemaServer = new MockGitHubServer({
      initialFiles: {
        '.picgo/index.json': JSON.stringify({
          version: 1,
          images: {
            'not-a-sha256': {
              path: 'images/foo.png',
              url: 'https://example.com/foo.png',
              size: 12,
              mimeType: 'image/png',
              createdAt: '2026-12-02T00:00:00.000Z'
            }
          }
        })
      }
    })
    const uploader = makeUploader(badSchemaServer)

    await expect(
      uploader.uploadBatch([{ buffer: PNG_A, fileName: 'bad-schema.png', extname: '.png' }])
    ).rejects.toThrow(CorruptedIndexError)
  })

  it('never treats a verification API failure as a deduplication hit', async () => {
    const hashA = calculateSha256(PNG_A)
    const server = new MockGitHubServer({
      initialFiles: {
        [`images/${hashA}.png`]: PNG_A,
        '.picgo/index.json': JSON.stringify({
          version: 1,
          images: {
            [hashA]: {
              path: `images/${hashA}.png`,
              url: `https://raw.githubusercontent.com/test-owner/test-images/main/images/${hashA}.png`,
              size: PNG_A.byteLength,
              mimeType: 'image/png',
              createdAt: '2026-12-02T00:00:00.000Z'
            }
          }
        })
      },
      interceptor: (req) => {
        if (req.method === 'HEAD') {
          return new Response(JSON.stringify({ message: 'Bad credentials' }), {
            status: 401,
            headers: { 'content-type': 'application/json' }
          })
        }
        return null
      }
    })

    const uploader = makeUploader(server, { enableVerification: true })
    await expect(
      uploader.uploadBatch([{ buffer: PNG_A, fileName: 'verify-fail.png', extname: '.png' }])
    ).rejects.toThrow(AuthenticationError)
  })

  it('rejects unsupported image input before making any GitHub API call', async () => {
    const server = new MockGitHubServer()
    const uploader = makeUploader(server)

    await expect(uploader.uploadBatch([{ fileName: 'missing-data.png' }])).rejects.toThrow(
      UnsupportedImageInputError
    )
    expect(server.requests).toHaveLength(0)
  })
})
