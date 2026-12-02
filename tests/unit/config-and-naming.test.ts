import { describe, expect, it } from 'vitest'
import {
  ConfigurationError,
  buildImageUrl,
  buildTargetRepoPath,
  disambiguateRepoPath,
  generateRelativeFileName,
  parseAndValidateConfig
} from '../../src/lib'

const SAMPLE_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f9011223344556677889900aabbccddeeff'

describe('Configuration Validation', () => {
  const validRaw = {
    token: 'ghp_test_token_123',
    owner: 'octocat',
    repo: 'image-bed',
    branch: 'main',
    imageDir: 'images',
    indexPath: '.picgo/index.json',
    namingStrategy: 'hash-ext',
    enableVerification: true,
    retryCount: 5
  }

  it('parses valid config with sensible defaults and string coercion', () => {
    const config = parseAndValidateConfig({
      token: '  ghp_secret  ',
      owner: 'octocat',
      repo: 'my-images',
      enableVerification: 'false',
      retryCount: '7',
      cacheTtlSeconds: '120'
    })

    expect(config.token).toBe('ghp_secret')
    expect(config.branch).toBe('main')
    expect(config.imageDir).toBe('images')
    expect(config.indexPath).toBe('.picgo/index.json')
    expect(config.namingStrategy).toBe('hash-ext')
    expect(config.enableVerification).toBe(false)
    expect(config.retryCount).toBe(7)
    expect(config.cacheTtlSeconds).toBe(120)
  })

  it('rejects missing required fields and malformed settings', () => {
    expect(() => parseAndValidateConfig(null)).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, token: '' })).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, token: 'bad token' })).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, owner: '' })).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, owner: 'bad/owner' })).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, repo: '' })).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, imageDir: '' })).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, indexPath: '.picgo/index.txt' })).toThrow(
      ConfigurationError
    )
    expect(() => parseAndValidateConfig({ ...validRaw, cdnPrefix: 'ftp://invalid.example' })).toThrow(
      ConfigurationError
    )
    expect(() => parseAndValidateConfig({ ...validRaw, namingStrategy: 'unknown' })).toThrow(
      ConfigurationError
    )
    expect(() => parseAndValidateConfig({ ...validRaw, retryCount: 99 })).toThrow(ConfigurationError)
    expect(() => parseAndValidateConfig({ ...validRaw, cacheTtlSeconds: -1 })).toThrow(ConfigurationError)
  })
})

describe('Naming Strategies and URL Building', () => {
  const fixedDate = new Date('2026-12-02T08:09:10.000Z')

  it('supports hash-ext, hash, original, and custom template strategies', () => {
    expect(
      generateRelativeFileName({
        strategy: 'hash-ext',
        sha256: SAMPLE_HASH,
        extension: 'png',
        originalFileName: 'Screenshot 1.png'
      })
    ).toBe(`${SAMPLE_HASH}.png`)

    expect(
      generateRelativeFileName({
        strategy: 'hash',
        sha256: SAMPLE_HASH,
        extension: 'png',
        originalFileName: 'Screenshot 1.png'
      })
    ).toBe(SAMPLE_HASH)

    expect(
      generateRelativeFileName({
        strategy: 'original',
        sha256: SAMPLE_HASH,
        extension: 'png',
        originalFileName: 'My Screenshot (1).png'
      })
    ).toBe('My_Screenshot_(1).png')

    expect(
      generateRelativeFileName({
        strategy: 'template',
        template: '{year}/{month}/{day}/{sha256:16}-{origin}.{ext}',
        sha256: SAMPLE_HASH,
        extension: 'webp',
        originalFileName: 'hero banner.webp',
        now: fixedDate
      })
    ).toBe(`2026/12/02/${SAMPLE_HASH.slice(0, 16)}-hero_banner.webp`)
  })

  it('sanitizes traversal segments and disambiguates colliding paths', () => {
    const repoPath = buildTargetRepoPath('/images//sub/', '../evil/../photo.png')
    expect(repoPath).toBe('images/sub/evil/photo.png')

    const disambiguated1 = disambiguateRepoPath('images/photo.png', SAMPLE_HASH, 1)
    expect(disambiguated1).toBe(`images/photo-${SAMPLE_HASH.slice(0, 8)}.png`)

    const disambiguated2 = disambiguateRepoPath('images/photo.png', SAMPLE_HASH, 2)
    expect(disambiguated2).toBe(`images/photo-${SAMPLE_HASH.slice(0, 12)}-2.png`)
  })

  it('builds default raw GitHub URLs and custom CDN URLs', () => {
    expect(
      buildImageUrl(
        { owner: 'octocat', repo: 'image-bed', branch: 'main' },
        'images/my file.png'
      )
    ).toBe('https://raw.githubusercontent.com/octocat/image-bed/main/images/my%20file.png')

    expect(
      buildImageUrl(
        {
          owner: 'octocat',
          repo: 'image-bed',
          branch: 'main',
          cdnPrefix: 'https://cdn.jsdelivr.net/gh/octocat/image-bed@main/'
        },
        'images/abc.png'
      )
    ).toBe('https://cdn.jsdelivr.net/gh/octocat/image-bed@main/images/abc.png')

    expect(
      buildImageUrl(
        {
          owner: 'octocat',
          repo: 'image-bed',
          branch: 'main',
          cdnPrefix: 'https://cdn.example.com/{owner}/{repo}/{branch}/{path}'
        },
        'images/abc.png'
      )
    ).toBe('https://cdn.example.com/octocat/image-bed/main/images/abc.png')
  })
})
