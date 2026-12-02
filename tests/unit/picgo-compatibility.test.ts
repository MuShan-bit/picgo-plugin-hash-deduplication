import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { PicGo } from 'picgo'
import { afterEach, describe, expect, it } from 'vitest'
import plugin from '../../src/index'
import { ALIYUN_UPLOADER_ID, TCYUN_UPLOADER_ID, UPLOADER_ID, calculateSha256 } from '../../src/lib'
import { MockGitHubServer } from '../helpers/mock-github'
import { MockObjectStorageServer } from '../helpers/mock-object-storage'

const requireFromHere = createRequire(import.meta.url)

// Valid 1x1 transparent PNG
const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

describe('PicGo-Core Lifecycle Compatibility', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('registers cleanly with PicGo and executes normal end-to-end uploads with deduplication', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-compat-'))
    const configPath = path.join(tmpDir, 'config.json')
    const img1Path = path.join(tmpDir, 'first-copy.png')
    const img2Path = path.join(tmpDir, 'second-copy.png')

    try {
      await fs.writeFile(img1Path, VALID_1X1_PNG)
      await fs.writeFile(img2Path, VALID_1X1_PNG)
      await fs.writeFile(configPath, JSON.stringify({ silent: true }), 'utf8')

      const server = new MockGitHubServer()
      globalThis.fetch = server.createFetch()

      const picgo = new PicGo(configPath)
      picgo.i18n.setLanguage('en')
      picgo.pluginLoader.registerPlugin('picgo-plugin-hash-deduplication', plugin)

      const registered = picgo.helper.uploader.get(UPLOADER_ID)
      expect(registered).toBeDefined()
      expect(registered?.name).toBe('GitHub (SHA-256 Dedup)')
      expect(typeof registered?.config).toBe('function')

      const schema = registered!.config!(picgo)
      const schemaFieldNames = schema.map((field) => field.name)
      expect(schemaFieldNames).toEqual(
        expect.arrayContaining([
          'token',
          'owner',
          'repo',
          'branch',
          'imageDir',
          'indexPath',
          'cdnPrefix',
          'namingStrategy',
          'enableVerification',
          'retryCount'
        ])
      )

      picgo.setConfig({
        silent: true,
        picBed: {
          current: UPLOADER_ID,
          uploader: UPLOADER_ID,
          [UPLOADER_ID]: {
            token: 'ghp_valid_test_token',
            owner: 'test-owner',
            repo: 'test-images',
            branch: 'main',
            imageDir: 'images',
            indexPath: '.picgo/index.json',
            namingStrategy: 'hash-ext',
            enableVerification: true,
            retryCount: 3,
            cacheTtlSeconds: 0
          }
        }
      })

      const expectedHash = calculateSha256(VALID_1X1_PNG)
      const expectedUrl = `https://raw.githubusercontent.com/test-owner/test-images/main/images/${expectedHash}.png`

      // Upload #1 through PicGo's full pipeline (path transformer -> uploader -> output)
      const out1 = await picgo.upload([img1Path])
      expect(Array.isArray(out1)).toBe(true)
      const list1 = out1 as Array<{ imgUrl?: string; url?: string; buffer?: Buffer; fileName?: string }>
      expect(list1).toHaveLength(1)
      expect(list1[0].imgUrl).toBe(expectedUrl)
      expect(list1[0].url).toBe(expectedUrl)
      expect(list1[0].fileName).toBe(`${expectedHash}.png`)
      expect(list1[0].buffer).toBeUndefined()

      // Upload #2 of identical content with a different filename
      const out2 = await picgo.upload([img2Path])
      const list2 = out2 as Array<{ imgUrl?: string; url?: string }>
      expect(list2).toHaveLength(1)
      expect(list2[0].imgUrl).toBe(expectedUrl)

      // Image uploaded only once across both PicGo uploads
      expect(server.countRequests('PUT', '/contents/images/')).toBe(1)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('loads the compiled CommonJS dist/index.js export directly as PicGo PluginLoader requires', async () => {
    const distEntry = path.resolve(process.cwd(), 'dist/index.js')
    const cjsPlugin = requireFromHere(distEntry)
    expect(typeof cjsPlugin).toBe('function')

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-cjs-'))
    const configPath = path.join(tmpDir, 'config.json')
    try {
      await fs.writeFile(configPath, JSON.stringify({ silent: true }), 'utf8')
      const picgo = new PicGo(configPath)
      const pluginInstance = cjsPlugin(picgo)
      expect(pluginInstance.uploader).toBe(UPLOADER_ID)
      expect(typeof pluginInstance.register).toBe('function')

      pluginInstance.register(picgo)
      expect(picgo.helper.uploader.get(UPLOADER_ID)).toBeDefined()
      expect(picgo.helper.uploader.get(ALIYUN_UPLOADER_ID)).toBeDefined()
      expect(picgo.helper.uploader.get(TCYUN_UPLOADER_ID)).toBeDefined()
      expect(typeof picgo.helper.uploader.get(UPLOADER_ID)?.config).toBe('function')
      expect(typeof picgo.helper.uploader.get(ALIYUN_UPLOADER_ID)?.config).toBe('function')
      expect(typeof picgo.helper.uploader.get(TCYUN_UPLOADER_ID)?.config).toBe('function')

      // Verify package.json satisfies PicGo Desktop GUI getPluginList() requirements
      const pkg = JSON.parse(await fs.readFile(path.resolve(process.cwd(), 'package.json'), 'utf8'))
      expect(pkg.name).toMatch(/^picgo-plugin-/)
      expect(pkg.author?.name || pkg.author).toBeTruthy()
      expect(pkg.description).toBeTruthy()
      expect(pkg.version).toBeTruthy()
      expect(pkg.keywords).toContain('picgo-gui-plugin')
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })

  it('executes Aliyun OSS and Tencent COS uploads end-to-end through PicGo lifecycle', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-oss-cos-'))
    const configPath = path.join(tmpDir, 'config.json')
    const imgPath = path.join(tmpDir, 'sample.png')

    try {
      await fs.writeFile(imgPath, VALID_1X1_PNG)
      await fs.writeFile(configPath, JSON.stringify({ silent: true }), 'utf8')
      const expectedHash = calculateSha256(VALID_1X1_PNG)

      // 1. Aliyun OSS through PicGo
      const ossServer = new MockObjectStorageServer({
        provider: 'aliyun-oss',
        expectedHost: 'picgo-oss-bucket.oss-cn-hangzhou.aliyuncs.com'
      })
      globalThis.fetch = ossServer.createFetch()

      const picgo = new PicGo(configPath)
      picgo.pluginLoader.registerPlugin('picgo-plugin-hash-deduplication', plugin)
      picgo.setConfig({
        silent: true,
        picBed: {
          current: ALIYUN_UPLOADER_ID,
          uploader: ALIYUN_UPLOADER_ID,
          [ALIYUN_UPLOADER_ID]: {
            accessKeyId: 'ak_test',
            accessKeySecret: 'sk_test',
            bucket: 'picgo-oss-bucket',
            area: 'oss-cn-hangzhou',
            cacheTtlSeconds: 0
          }
        }
      })

      const ossOut1 = (await picgo.upload([imgPath])) as Array<{ imgUrl?: string }>
      const ossOut2 = (await picgo.upload([imgPath])) as Array<{ imgUrl?: string }>
      expect(ossOut1[0].imgUrl).toBe(
        `https://picgo-oss-bucket.oss-cn-hangzhou.aliyuncs.com/images/${expectedHash}.png`
      )
      expect(ossOut2[0].imgUrl).toBe(ossOut1[0].imgUrl)
      expect(ossServer.countRequests('PUT', '/images/')).toBe(1)

      // 2. Tencent COS through PicGo
      const cosServer = new MockObjectStorageServer({
        provider: 'tencent-cos',
        expectedHost: 'picgo-cos-1250000000.cos.ap-guangzhou.myqcloud.com'
      })
      globalThis.fetch = cosServer.createFetch()

      picgo.setConfig({
        silent: true,
        picBed: {
          current: TCYUN_UPLOADER_ID,
          uploader: TCYUN_UPLOADER_ID,
          [TCYUN_UPLOADER_ID]: {
            secretId: 'sid_test',
            secretKey: 'skey_test',
            bucket: 'picgo-cos',
            appId: '1250000000',
            area: 'ap-guangzhou',
            cacheTtlSeconds: 0
          }
        }
      })

      const cosOut1 = (await picgo.upload([imgPath])) as Array<{ imgUrl?: string }>
      const cosOut2 = (await picgo.upload([imgPath])) as Array<{ imgUrl?: string }>
      expect(cosOut1[0].imgUrl).toBe(
        `https://picgo-cos-1250000000.cos.ap-guangzhou.myqcloud.com/images/${expectedHash}.png`
      )
      expect(cosOut2[0].imgUrl).toBe(cosOut1[0].imgUrl)
      expect(cosServer.countRequests('PUT', '/images/')).toBe(1)
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
