import { describe, expect, it } from 'vitest'
import {
  GitHubDedupUploader,
  IndexCache,
  PendingRecoveryStore,
  ResolvedGitHubDedupConfig,
  calculateSha256,
  parseAndValidateConfig
} from '../../src/lib'
import { MockGitHubServer } from '../helpers/mock-github'

const PNG_1 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04
])
const PNG_2 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x09, 0x08, 0x07, 0x06
])

function makeConfig(overrides: Partial<ResolvedGitHubDedupConfig> = {}): ResolvedGitHubDedupConfig {
  return parseAndValidateConfig({
    token: 'ghp_valid_test_token',
    owner: 'test-owner',
    repo: 'test-images',
    branch: 'main',
    imageDir: 'images',
    indexPath: '.picgo/index.json',
    namingStrategy: 'hash-ext',
    enableVerification: true,
    retryCount: 5,
    cacheTtlSeconds: 60,
    ...overrides
  })
}

function makeUploader(
  server: MockGitHubServer,
  configOverrides: Partial<ResolvedGitHubDedupConfig> = {},
  options: { now?: () => number; cache?: IndexCache; pendingStore?: PendingRecoveryStore } = {}
): GitHubDedupUploader {
  const config = makeConfig(configOverrides)
  return new GitHubDedupUploader(config, {
    fetchImpl: server.createFetch(),
    cache:
      options.cache ??
      new IndexCache({
        ttlMs: config.cacheTtlSeconds * 1000,
        enableDiskCache: false,
        now: options.now
      }),
    pendingStore: options.pendingStore ?? new PendingRecoveryStore({ enableDiskPersistence: false }),
    sleep: async () => {}
  })
}

describe('Deduplication Workflows', () => {
  it('uploads on first upload and reuses existing URL on second upload without re-uploading', async () => {
    const server = new MockGitHubServer()
    const uploader = makeUploader(server)
    const hash1 = calculateSha256(PNG_1)

    // First upload
    const first = await uploader.uploadBatch([{ buffer: PNG_1, fileName: 'first.png', extname: '.png' }])
    expect(first).toHaveLength(1)
    expect(first[0].uploaded).toBe(true)
    expect(first[0].deduplicated).toBe(false)
    expect(first[0].path).toBe(`images/${hash1}.png`)
    expect(first[0].url).toBe(
      `https://raw.githubusercontent.com/test-owner/test-images/main/images/${hash1}.png`
    )
    expect(server.getFile(`images/${hash1}.png`)?.content.equals(PNG_1)).toBe(true)

    const imagePutCountAfterFirst = server.countRequests('PUT', '/contents/images/')
    expect(imagePutCountAfterFirst).toBe(1)

    // Second upload with a completely different filename
    const second = await uploader.uploadBatch([
      { buffer: Buffer.from(PNG_1), fileName: 'completely-different-name.png', extname: '.png' }
    ])
    expect(second).toHaveLength(1)
    expect(second[0].uploaded).toBe(false)
    expect(second[0].deduplicated).toBe(true)
    expect(second[0].url).toBe(first[0].url)

    // Must NOT send another image PUT or index PUT
    expect(server.countRequests('PUT', '/contents/images/')).toBe(1)
    expect(server.countRequests('PUT', '/contents/.picgo/index.json')).toBe(1)
  })

  it('deduplicates the same image uploaded from another computer/device using the remote index', async () => {
    const server = new MockGitHubServer()
    const deviceA = makeUploader(server)
    const deviceB = makeUploader(server) // Independent empty cache, simulating another computer

    const resA = await deviceA.uploadBatch([{ buffer: PNG_1, fileName: 'mac-screenshot.png', extname: '.png' }])
    expect(resA[0].uploaded).toBe(true)

    const resB = await deviceB.uploadBatch([
      { buffer: Buffer.from(PNG_1), fileName: 'windows-clipboard.png', extname: '.png' }
    ])
    expect(resB[0].uploaded).toBe(false)
    expect(resB[0].deduplicated).toBe(true)
    expect(resB[0].url).toBe(resA[0].url)
    expect(server.countRequests('PUT', '/contents/images/')).toBe(1)
  })

  it('self-heals an existing remote image that has a missing index entry without re-uploading', async () => {
    const hash1 = calculateSha256(PNG_1)
    // Image exists in GitHub, but .picgo/index.json does NOT contain it
    const server = new MockGitHubServer({
      initialFiles: {
        [`images/${hash1}.png`]: PNG_1
      }
    })
    const uploader = makeUploader(server)

    const res = await uploader.uploadBatch([{ buffer: PNG_1, fileName: 'orphan.png', extname: '.png' }])
    expect(res[0].uploaded).toBe(false)
    expect(res[0].recoveredExisting).toBe(true)
    expect(res[0].deduplicated).toBe(true)
    expect(res[0].path).toBe(`images/${hash1}.png`)

    // Index should now contain the recovered entry
    const indexRaw = server.getFileText('.picgo/index.json')
    expect(indexRaw).toBeDefined()
    const indexJson = JSON.parse(indexRaw!)
    expect(indexJson.images[hash1]).toBeDefined()
    expect(indexJson.images[hash1].path).toBe(`images/${hash1}.png`)
  })

  it('detects an index entry pointing to a missing remote image, re-uploads it, and repairs the index', async () => {
    const hash1 = calculateSha256(PNG_1)
    const staleIndex = {
      version: 1,
      images: {
        [hash1]: {
          path: `images/deleted-old.png`,
          url: `https://raw.githubusercontent.com/test-owner/test-images/main/images/deleted-old.png`,
          size: PNG_1.byteLength,
          mimeType: 'image/png',
          createdAt: '2026-01-01T00:00:00.000Z'
        }
      }
    }

    // Index references images/deleted-old.png, which does NOT exist in repo
    const server = new MockGitHubServer({
      initialFiles: {
        '.picgo/index.json': JSON.stringify(staleIndex)
      }
    })
    const uploader = makeUploader(server, { enableVerification: true })

    const res = await uploader.uploadBatch([{ buffer: PNG_1, fileName: 'fresh.png', extname: '.png' }])
    expect(res[0].uploaded).toBe(true)
    expect(res[0].deduplicated).toBe(false)
    expect(res[0].path).toBe(`images/${hash1}.png`)
    expect(server.getFile(`images/${hash1}.png`)?.content.equals(PNG_1)).toBe(true)

    // Remote index must now point to the valid re-uploaded path
    const updatedIndex = JSON.parse(server.getFileText('.picgo/index.json')!)
    expect(updatedIndex.images[hash1].path).toBe(`images/${hash1}.png`)
  })

  it('deduplicates duplicates within a single batch and commits the index once', async () => {
    const server = new MockGitHubServer()
    const uploader = makeUploader(server)

    const res = await uploader.uploadBatch([
      { buffer: PNG_1, fileName: 'a.png', extname: '.png' },
      { buffer: Buffer.from(PNG_1), fileName: 'b.png', extname: '.png' },
      { buffer: PNG_2, fileName: 'c.png', extname: '.png' }
    ])

    expect(res).toHaveLength(3)
    expect(res[0].uploaded).toBe(true)
    expect(res[1].uploaded).toBe(false)
    expect(res[1].deduplicated).toBe(true)
    expect(res[1].url).toBe(res[0].url)
    expect(res[2].uploaded).toBe(true)

    // Only 2 image PUTs and 1 single atomic index PUT for the entire batch
    expect(server.countRequests('PUT', '/contents/images/')).toBe(2)
    expect(server.countRequests('PUT', '/contents/.picgo/index.json')).toBe(1)
  })

  it('disambiguates filename collisions when using original naming strategy for different images', async () => {
    const server = new MockGitHubServer()
    const uploader = makeUploader(server, { namingStrategy: 'original' })

    const first = await uploader.uploadBatch([
      { buffer: PNG_1, fileName: 'screenshot.png', extname: '.png' }
    ])
    const second = await uploader.uploadBatch([
      { buffer: PNG_2, fileName: 'screenshot.png', extname: '.png' }
    ])

    expect(first[0].path).toBe('images/screenshot.png')
    expect(second[0].path).toBe(`images/screenshot-${calculateSha256(PNG_2).slice(0, 8)}.png`)
    expect(server.getFile(first[0].path)?.content.equals(PNG_1)).toBe(true)
    expect(server.getFile(second[0].path)?.content.equals(PNG_2)).toBe(true)
  })

  it('uses TTL cache and ETag 304 revalidation to avoid redundant downloads', async () => {
    let clock = 1_000_000
    const server = new MockGitHubServer()
    const uploader = makeUploader(server, { cacheTtlSeconds: 60 }, { now: () => clock })

    // 1. Initial upload populates cache
    await uploader.uploadBatch([{ buffer: PNG_1, fileName: 'one.png', extname: '.png' }])
    const getIndexCountAfter1 = server.countRequests('GET', '/contents/.picgo/index.json')

    // 2. Within TTL (10s later) -> uses local cache with 0 GET index calls
    clock += 10_000
    await uploader.uploadBatch([{ buffer: PNG_1, fileName: 'two.png', extname: '.png' }])
    expect(server.countRequests('GET', '/contents/.picgo/index.json')).toBe(getIndexCountAfter1)

    // 3. After TTL expires (120s later) -> sends conditional GET with ETag and receives 304
    clock += 120_000
    const res3 = await uploader.uploadBatch([{ buffer: PNG_1, fileName: 'three.png', extname: '.png' }])
    expect(res3[0].deduplicated).toBe(true)
    expect(server.countRequests('GET', '/contents/.picgo/index.json')).toBe(getIndexCountAfter1 + 1)
  })

  it('applies CDN prefix override on both new uploads and deduplicated reuses', async () => {
    const server = new MockGitHubServer()
    const uploaderA = makeUploader(server)
    const uploaderB = makeUploader(server, {
      cdnPrefix: 'https://cdn.jsdelivr.net/gh/test-owner/test-images@main'
    })

    const hash1 = calculateSha256(PNG_1)
    await uploaderA.uploadBatch([{ buffer: PNG_1, fileName: 'a.png', extname: '.png' }])
    const resB = await uploaderB.uploadBatch([{ buffer: PNG_1, fileName: 'b.png', extname: '.png' }])

    expect(resB[0].deduplicated).toBe(true)
    expect(resB[0].url).toBe(
      `https://cdn.jsdelivr.net/gh/test-owner/test-images@main/images/${hash1}.png`
    )
  })

  it('falls back to Git Blobs API when remote index exceeds 1 MB Contents API limit', async () => {
    const hash1 = calculateSha256(PNG_1)
    const indexPayload = JSON.stringify({
      version: 1,
      images: {
        [hash1]: {
          path: `images/${hash1}.png`,
          url: `https://raw.githubusercontent.com/test-owner/test-images/main/images/${hash1}.png`,
          size: PNG_1.byteLength,
          mimeType: 'image/png',
          createdAt: '2026-12-02T00:00:00.000Z'
        }
      }
    })

    const server = new MockGitHubServer({
      initialFiles: {
        [`images/${hash1}.png`]: PNG_1,
        '.picgo/index.json': indexPayload
      },
      interceptor: (req) => {
        if (req.method === 'GET' && req.pathname.endsWith('/contents/.picgo/index.json')) {
          return new Response(
            JSON.stringify({
              message: 'This API returns blobs up to 1 MB in size.',
              errors: [{ resource: 'Blob', field: 'data', code: 'too_large' }]
            }),
            { status: 403, headers: { 'content-type': 'application/json' } }
          )
        }
        return null
      }
    })

    const uploader = makeUploader(server)
    const res = await uploader.uploadBatch([{ buffer: PNG_1, fileName: 'large-index-test.png', extname: '.png' }])
    expect(res[0].deduplicated).toBe(true)
    expect(res[0].uploaded).toBe(false)
    expect(server.countRequests('GET', '/git/blobs/')).toBe(1)
  })
})
