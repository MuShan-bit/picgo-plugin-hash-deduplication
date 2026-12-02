import { describe, expect, it } from 'vitest'
import {
  AliyunDedupUploader,
  AuthenticationError,
  BucketNotFoundError,
  ConfigurationError,
  IndexCache,
  PendingRecoveryStore,
  TcyunDedupUploader,
  calculateSha256,
  parseAndValidateAliyunConfig,
  parseAndValidateTcyunConfig,
  resolveCosFullBucket,
  signAliyunOssV1,
  signTencentCos
} from '../../src/lib'
import { MockObjectStorageServer } from '../helpers/mock-object-storage'

const PNG_1 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04])
const PNG_2 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xaa, 0xbb, 0xcc, 0xdd])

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

describe('OSS & COS Signatures and Configuration Validation', () => {
  it('computes deterministic Aliyun OSS V1 Authorization signature', () => {
    const auth = signAliyunOssV1({
      method: 'PUT',
      accessKeyId: 'LTAI5tTestKeyId',
      accessKeySecret: 'TestSecretKey',
      bucket: 'my-images',
      objectKey: 'images/abc.png',
      contentMd5: '1B2M2Y8AsgTpgAmY7PhCfg==',
      contentType: 'image/png',
      date: 'Wed, 02 Dec 2026 06:00:00 GMT',
      ossHeaders: {
        'x-oss-meta-sha256': 'deadbeef',
        'x-oss-forbid-overwrite': 'true'
      }
    })
    expect(auth).toMatch(/^OSS LTAI5tTestKeyId:[A-Za-z0-9+/=]+$/)
  })

  it('computes deterministic Tencent COS XML API signature and resolves bucket-appId', () => {
    const auth = signTencentCos({
      method: 'PUT',
      pathname: '/images/abc.png',
      headers: {
        host: 'my-images-1250000000.cos.ap-guangzhou.myqcloud.com',
        'content-type': 'image/png',
        'if-none-match': '*'
      },
      secretId: 'AKIDTestSecretId',
      secretKey: 'TestSecretKey',
      nowUnix: 1796191200,
      expiresSeconds: 600
    })
    expect(auth).toContain('q-sign-algorithm=sha1')
    expect(auth).toContain('q-ak=AKIDTestSecretId')
    expect(auth).toContain('q-key-time=1796191200;1796191800')
    expect(auth).toContain('q-header-list=content-type;host;if-none-match')

    expect(resolveCosFullBucket('my-images', '1250000000')).toBe('my-images-1250000000')
    expect(resolveCosFullBucket('my-images-1250000000', '1250000000')).toBe('my-images-1250000000')
  })

  it('validates Aliyun OSS and Tencent COS configurations strictly', () => {
    expect(() => parseAndValidateAliyunConfig(null)).toThrow(ConfigurationError)
    expect(() =>
      parseAndValidateAliyunConfig({
        accessKeyId: 'ak',
        accessKeySecret: 'sk',
        bucket: 'BAD_BUCKET',
        area: 'oss-cn-hangzhou'
      })
    ).toThrow(ConfigurationError)

    const validAliyun = parseAndValidateAliyunConfig({
      accessKeyId: 'ak_123',
      accessKeySecret: 'sk_456',
      bucket: 'my-images',
      area: 'oss-cn-hangzhou'
    })
    expect(validAliyun.imageDir).toBe('images')
    expect(validAliyun.indexPath).toBe('.picgo/index.json')

    expect(() => parseAndValidateTcyunConfig(null)).toThrow(ConfigurationError)
    expect(() =>
      parseAndValidateTcyunConfig({
        secretId: 'sid',
        secretKey: 'skey',
        bucket: 'my-images',
        appId: 'not-digits',
        area: 'ap-guangzhou'
      })
    ).toThrow(ConfigurationError)

    const validTcyun = parseAndValidateTcyunConfig({
      secretId: 'sid_123',
      secretKey: 'skey_456',
      bucket: 'my-images',
      appId: '1250000000',
      area: 'ap-guangzhou'
    })
    expect(validTcyun.bucket).toBe('my-images')
    expect(validTcyun.appId).toBe('1250000000')
  })
})

describe('Aliyun OSS SHA-256 Deduplication', () => {
  const baseConfig = parseAndValidateAliyunConfig({
    accessKeyId: 'LTAI_test',
    accessKeySecret: 'secret_test',
    bucket: 'my-images',
    area: 'oss-cn-hangzhou',
    imageDir: 'images',
    indexPath: '.picgo/index.json',
    namingStrategy: 'hash-ext',
    enableVerification: true,
    retryCount: 5,
    cacheTtlSeconds: 60
  })

  function makeAliyunClient(
    server: MockObjectStorageServer,
    overrides: Partial<typeof baseConfig> = {}
  ): AliyunDedupUploader {
    return new AliyunDedupUploader(
      { ...baseConfig, ...overrides },
      {
        fetchImpl: server.createFetch(),
        cache: new IndexCache({ ttlMs: 60_000, enableDiskCache: false }),
        pendingStore: new PendingRecoveryStore({ enableDiskPersistence: false }),
        sleep: async () => {}
      }
    )
  }

  it('uploads once and deduplicates across devices with custom CDN and options suffix', async () => {
    const server = new MockObjectStorageServer({
      provider: 'aliyun-oss',
      expectedHost: 'my-images.oss-cn-hangzhou.aliyuncs.com'
    })

    const deviceA = makeAliyunClient(server)
    const deviceB = makeAliyunClient(server, {
      cdnPrefix: 'https://img.example.com',
      options: '?x-oss-process=image/format,webp'
    })

    const hash1 = calculateSha256(PNG_1)
    const resA = await deviceA.uploadBatch([{ buffer: PNG_1, fileName: 'a.png', extname: '.png' }])
    expect(resA[0].uploaded).toBe(true)
    expect(resA[0].url).toBe(`https://my-images.oss-cn-hangzhou.aliyuncs.com/images/${hash1}.png`)
    expect(server.getObject(`images/${hash1}.png`)?.metadata.sha256).toBe(hash1)

    const resB = await deviceB.uploadBatch([
      { buffer: Buffer.from(PNG_1), fileName: 'renamed.png', extname: '.png' }
    ])
    expect(resB[0].uploaded).toBe(false)
    expect(resB[0].deduplicated).toBe(true)
    expect(resB[0].url).toBe(`https://img.example.com/images/${hash1}.png?x-oss-process=image/format,webp`)
    expect(server.countRequests('PUT', '/images/')).toBe(1)
  })

  it('self-heals an unindexed existing OSS object via MD5 ETag and handles original filename collisions', async () => {
    const hash1 = calculateSha256(PNG_1)
    const hash2 = calculateSha256(PNG_2)
    const server = new MockObjectStorageServer({
      provider: 'aliyun-oss',
      expectedHost: 'my-images.oss-cn-hangzhou.aliyuncs.com',
      initialObjects: {
        // Pre-existing object uploaded outside our plugin (no x-oss-meta-sha256, only MD5 ETag)
        [`images/${hash1}.png`]: { content: PNG_1, contentType: 'image/png' },
        // Existing object occupying images/screenshot.png with PNG_1
        'images/screenshot.png': { content: PNG_1, contentType: 'image/png' }
      }
    })

    const clientHashExt = makeAliyunClient(server)
    const healed = await clientHashExt.uploadBatch([
      { buffer: PNG_1, fileName: 'orphan.png', extname: '.png' }
    ])
    expect(healed[0].uploaded).toBe(false)
    expect(healed[0].recoveredExisting).toBe(true)

    const clientOriginal = makeAliyunClient(server, { namingStrategy: 'original' })
    const collided = await clientOriginal.uploadBatch([
      { buffer: PNG_2, fileName: 'screenshot.png', extname: '.png' }
    ])
    expect(collided[0].uploaded).toBe(true)
    expect(collided[0].path).toBe(`images/screenshot-${hash2.slice(0, 8)}.png`)
  })

  it('handles simultaneous concurrent OSS uploads without losing index updates (409/412 retry)', async () => {
    const waitAtIndexPut = createBarrier(2)
    let firstWave = 0

    const server = new MockObjectStorageServer({
      provider: 'aliyun-oss',
      expectedHost: 'my-images.oss-cn-hangzhou.aliyuncs.com',
      interceptor: async (req) => {
        if (req.method === 'PUT' && req.pathname.endsWith('/.picgo/index.json') && firstWave < 2) {
          firstWave++
          await waitAtIndexPut()
        }
        return null
      }
    })

    const clientA = makeAliyunClient(server)
    const clientB = makeAliyunClient(server)

    await Promise.all([
      clientA.uploadBatch([{ buffer: PNG_1, fileName: 'a.png', extname: '.png' }]),
      clientB.uploadBatch([{ buffer: PNG_2, fileName: 'b.png', extname: '.png' }])
    ])

    const finalIndex = JSON.parse(server.getObjectText('.picgo/index.json')!)
    expect(Object.keys(finalIndex.images).sort()).toEqual(
      [calculateSha256(PNG_1), calculateSha256(PNG_2)].sort()
    )
  })

  it('throws BucketNotFoundError and AuthenticationError for OSS error responses', async () => {
    const missingBucketServer = new MockObjectStorageServer({
      provider: 'aliyun-oss',
      expectedHost: 'my-images.oss-cn-hangzhou.aliyuncs.com',
      bucketExists: false
    })
    await expect(
      makeAliyunClient(missingBucketServer).uploadBatch([
        { buffer: PNG_1, fileName: 'a.png', extname: '.png' }
      ])
    ).rejects.toThrow(BucketNotFoundError)

    const badAuthServer = new MockObjectStorageServer({
      provider: 'aliyun-oss',
      expectedHost: 'my-images.oss-cn-hangzhou.aliyuncs.com',
      authValidator: () => false
    })
    await expect(
      makeAliyunClient(badAuthServer).uploadBatch([
        { buffer: PNG_1, fileName: 'a.png', extname: '.png' }
      ])
    ).rejects.toThrow(AuthenticationError)
  })
})

describe('Tencent Cloud COS SHA-256 Deduplication', () => {
  const baseConfig = parseAndValidateTcyunConfig({
    secretId: 'AKID_test',
    secretKey: 'secret_key_test',
    bucket: 'my-images',
    appId: '1250000000',
    area: 'ap-guangzhou',
    imageDir: 'images',
    indexPath: '.picgo/index.json',
    namingStrategy: 'hash-ext',
    enableVerification: true,
    retryCount: 5,
    cacheTtlSeconds: 60
  })

  function makeCosClient(
    server: MockObjectStorageServer,
    overrides: Partial<typeof baseConfig> = {}
  ): TcyunDedupUploader {
    return new TcyunDedupUploader(
      { ...baseConfig, ...overrides },
      {
        fetchImpl: server.createFetch(),
        cache: new IndexCache({ ttlMs: 60_000, enableDiskCache: false }),
        pendingStore: new PendingRecoveryStore({ enableDiskPersistence: false }),
        sleep: async () => {}
      }
    )
  }

  it('uploads once, deduplicates across devices, and handles COS If-None-Match/If-Match concurrency', async () => {
    const waitAtIndexPut = createBarrier(2)
    let firstWave = 0

    const server = new MockObjectStorageServer({
      provider: 'tencent-cos',
      expectedHost: 'my-images-1250000000.cos.ap-guangzhou.myqcloud.com',
      interceptor: async (req) => {
        if (req.method === 'PUT' && req.pathname.endsWith('/.picgo/index.json') && firstWave < 2) {
          firstWave++
          await waitAtIndexPut()
        }
        return null
      }
    })

    const clientA = makeCosClient(server)
    const clientB = makeCosClient(server)

    const [resA, resB] = await Promise.all([
      clientA.uploadBatch([{ buffer: PNG_1, fileName: 'a.png', extname: '.png' }]),
      clientB.uploadBatch([{ buffer: PNG_2, fileName: 'b.png', extname: '.png' }])
    ])

    const hash1 = calculateSha256(PNG_1)
    const hash2 = calculateSha256(PNG_2)
    expect(resA[0].url).toBe(
      `https://my-images-1250000000.cos.ap-guangzhou.myqcloud.com/images/${hash1}.png`
    )
    expect(resB[0].uploaded).toBe(true)

    const finalIndex = JSON.parse(server.getObjectText('.picgo/index.json')!)
    expect(Object.keys(finalIndex.images).sort()).toEqual([hash1, hash2].sort())

    // Third device uploads PNG_1 again -> deduplicated!
    const deviceC = makeCosClient(server, {
      cdnPrefix: 'https://cos-cdn.example.com',
      options: '?imageMogr2/format/webp'
    })
    const resC = await deviceC.uploadBatch([
      { buffer: Buffer.from(PNG_1), fileName: 'another-name.png', extname: '.png' }
    ])
    expect(resC[0].uploaded).toBe(false)
    expect(resC[0].deduplicated).toBe(true)
    expect(resC[0].url).toBe(`https://cos-cdn.example.com/images/${hash1}.png?imageMogr2/format/webp`)
    expect(server.countRequests('PUT', '/images/')).toBe(2)
  })

  it('repairs stale COS index entries when remote object was manually deleted', async () => {
    const hash1 = calculateSha256(PNG_1)
    const server = new MockObjectStorageServer({
      provider: 'tencent-cos',
      expectedHost: 'my-images-1250000000.cos.ap-guangzhou.myqcloud.com',
      initialObjects: {
        '.picgo/index.json': {
          content: JSON.stringify({
            version: 1,
            images: {
              [hash1]: {
                path: 'images/deleted.png',
                url: 'https://my-images-1250000000.cos.ap-guangzhou.myqcloud.com/images/deleted.png',
                size: PNG_1.byteLength,
                mimeType: 'image/png',
                createdAt: '2026-12-01T00:00:00.000Z'
              }
            }
          }),
          contentType: 'application/json'
        }
      }
    })

    const client = makeCosClient(server)
    const res = await client.uploadBatch([{ buffer: PNG_1, fileName: 'reupload.png', extname: '.png' }])
    expect(res[0].uploaded).toBe(true)
    expect(res[0].path).toBe(`images/${hash1}.png`)

    const repaired = JSON.parse(server.getObjectText('.picgo/index.json')!)
    expect(repaired.images[hash1].path).toBe(`images/${hash1}.png`)
  })
})
