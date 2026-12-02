import { describe, expect, it } from 'vitest'
import {
  GitHubDedupUploader,
  IndexCache,
  PendingRecoveryStore,
  calculateSha256,
  parseAndValidateConfig
} from '../../src/lib'
import { MockGitHubServer } from '../helpers/mock-github'

function makePng(seed: number): Buffer {
  return Buffer.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    seed & 0xff,
    (seed >> 8) & 0xff,
    0xaa,
    0xbb
  ])
}

function createBarrier(parties: number): () => Promise<void> {
  let arrived = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  return async () => {
    arrived++
    if (arrived >= parties) {
      release()
    }
    await gate
  }
}

function makeClient(server: MockGitHubServer, retryCount = 6): GitHubDedupUploader {
  const config = parseAndValidateConfig({
    token: 'ghp_valid_test_token',
    owner: 'test-owner',
    repo: 'test-images',
    branch: 'main',
    imageDir: 'images',
    indexPath: '.picgo/index.json',
    namingStrategy: 'hash-ext',
    enableVerification: true,
    retryCount,
    cacheTtlSeconds: 60
  })

  return new GitHubDedupUploader(config, {
    fetchImpl: server.createFetch(),
    cache: new IndexCache({ ttlMs: 60_000, enableDiskCache: false }),
    pendingStore: new PendingRecoveryStore({ enableDiskPersistence: false }),
    sleep: async () => {}
  })
}

describe('Concurrency and Optimistic Locking', () => {
  it('handles two clients uploading the exact same image simultaneously without duplicates or errors', async () => {
    const img = makePng(1)
    const hash = calculateSha256(img)
    const waitAtIndexRead = createBarrier(2)
    let indexReads = 0

    const server = new MockGitHubServer({
      interceptor: async (req) => {
        // Synchronize both clients so both observe an empty remote index before either uploads
        if (req.method === 'GET' && req.pathname.endsWith('/contents/.picgo/index.json') && indexReads < 2) {
          indexReads++
          await waitAtIndexRead()
        }
        return null
      }
    })

    const clientA = makeClient(server)
    const clientB = makeClient(server)

    const [resA, resB] = await Promise.all([
      clientA.uploadBatch([{ buffer: Buffer.from(img), fileName: 'client-a.png', extname: '.png' }]),
      clientB.uploadBatch([{ buffer: Buffer.from(img), fileName: 'client-b.png', extname: '.png' }])
    ])

    expect(resA[0].url).toBe(resB[0].url)
    expect(resA[0].path).toBe(`images/${hash}.png`)

    const finalIndex = JSON.parse(server.getFileText('.picgo/index.json')!)
    expect(Object.keys(finalIndex.images)).toEqual([hash])
    expect(finalIndex.images[hash].path).toBe(`images/${hash}.png`)
  })

  it('handles two clients uploading different images simultaneously without losing either index update', async () => {
    const imgA = makePng(10)
    const imgB = makePng(20)
    const hashA = calculateSha256(imgA)
    const hashB = calculateSha256(imgB)

    const waitAtIndexPut = createBarrier(2)
    let firstWavePuts = 0

    const server = new MockGitHubServer({
      interceptor: async (req) => {
        // Force both clients to race on the very first index creation PUT
        if (req.method === 'PUT' && req.pathname.endsWith('/contents/.picgo/index.json') && firstWavePuts < 2) {
          firstWavePuts++
          await waitAtIndexPut()
        }
        return null
      }
    })

    const clientA = makeClient(server)
    const clientB = makeClient(server)

    const [resA, resB] = await Promise.all([
      clientA.uploadBatch([{ buffer: imgA, fileName: 'a.png', extname: '.png' }]),
      clientB.uploadBatch([{ buffer: imgB, fileName: 'b.png', extname: '.png' }])
    ])

    expect(resA[0].uploaded).toBe(true)
    expect(resB[0].uploaded).toBe(true)

    const finalIndex = JSON.parse(server.getFileText('.picgo/index.json')!)
    expect(Object.keys(finalIndex.images).sort()).toEqual([hashA, hashB].sort())
    expect(finalIndex.images[hashA].path).toBe(`images/${hashA}.png`)
    expect(finalIndex.images[hashB].path).toBe(`images/${hashB}.png`)
  })

  it('preserves all entries across 5 concurrent clients updating an existing index', async () => {
    const seedImg = makePng(999)
    const seedHash = calculateSha256(seedImg)
    const initialIndex = {
      version: 1,
      images: {
        [seedHash]: {
          path: `images/${seedHash}.png`,
          url: `https://raw.githubusercontent.com/test-owner/test-images/main/images/${seedHash}.png`,
          size: seedImg.byteLength,
          mimeType: 'image/png',
          createdAt: '2026-12-01T00:00:00.000Z'
        }
      }
    }

    const waitAtInitialRead = createBarrier(5)
    let initialReads = 0

    const server = new MockGitHubServer({
      initialFiles: {
        [`images/${seedHash}.png`]: seedImg,
        '.picgo/index.json': JSON.stringify(initialIndex)
      },
      interceptor: async (req) => {
        if (req.method === 'GET' && req.pathname.endsWith('/contents/.picgo/index.json') && initialReads < 5) {
          initialReads++
          await waitAtInitialRead()
        }
        return null
      }
    })

    const images = [1, 2, 3, 4, 5].map((i) => makePng(100 + i))
    const clients = images.map(() => makeClient(server, 10))

    const results = await Promise.all(
      clients.map((client, idx) =>
        client.uploadBatch([{ buffer: images[idx], fileName: `img-${idx}.png`, extname: '.png' }])
      )
    )

    expect(results).toHaveLength(5)
    const finalIndex = JSON.parse(server.getFileText('.picgo/index.json')!)
    const expectedHashes = [seedHash, ...images.map((b) => calculateSha256(b))].sort()
    expect(Object.keys(finalIndex.images).sort()).toEqual(expectedHashes)
  })

  it('retries and succeeds after transient GitHub API 409 conflicts', async () => {
    let conflictInjections = 0
    const server = new MockGitHubServer({
      interceptor: (req) => {
        if (
          req.method === 'PUT' &&
          req.pathname.endsWith('/contents/.picgo/index.json') &&
          conflictInjections < 2
        ) {
          conflictInjections++
          return new Response(JSON.stringify({ message: 'SHA conflict' }), {
            status: 409,
            headers: { 'content-type': 'application/json' }
          })
        }
        return null
      }
    })

    const client = makeClient(server, 4)
    const img = makePng(42)
    const res = await client.uploadBatch([{ buffer: img, fileName: 'retry.png', extname: '.png' }])

    expect(res[0].uploaded).toBe(true)
    expect(conflictInjections).toBe(2)
    const finalIndex = JSON.parse(server.getFileText('.picgo/index.json')!)
    expect(finalIndex.images[calculateSha256(img)]).toBeDefined()
  })
})
