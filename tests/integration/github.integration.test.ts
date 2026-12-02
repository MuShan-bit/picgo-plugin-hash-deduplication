import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  GitHubDedupUploader,
  IndexCache,
  PendingRecoveryStore,
  parseAndValidateConfig
} from '../../src/lib'

const RUN_INTEGRATION = process.env.RUN_GITHUB_INTEGRATION === '1'
const describeIntegration = RUN_INTEGRATION ? describe : describe.skip

/**
 * Optional live integration test against a real GitHub test repository.
 *
 * Run with:
 *   RUN_GITHUB_INTEGRATION=1 \
 *   GITHUB_TEST_TOKEN=ghp_xxx \
 *   GITHUB_TEST_OWNER=your-username \
 *   GITHUB_TEST_REPO=your-test-repo \
 *   GITHUB_TEST_BRANCH=main \
 *   npm run test:integration
 */
describeIntegration('Live GitHub Repository Integration', () => {
  it('uploads an image once, creates/updates the remote index, and deduplicates across devices', async () => {
    const token = process.env.GITHUB_TEST_TOKEN
    const owner = process.env.GITHUB_TEST_OWNER
    const repo = process.env.GITHUB_TEST_REPO
    const branch = process.env.GITHUB_TEST_BRANCH ?? 'main'

    if (!token || !owner || !repo) {
      throw new Error(
        'Missing GITHUB_TEST_TOKEN, GITHUB_TEST_OWNER, or GITHUB_TEST_REPO environment variables.'
      )
    }

    const runId = crypto.randomBytes(6).toString('hex')
    const config = parseAndValidateConfig({
      token,
      owner,
      repo,
      branch,
      imageDir: `integration-tests/${runId}/images`,
      indexPath: `integration-tests/${runId}/.picgo/index.json`,
      namingStrategy: 'hash-ext',
      enableVerification: true,
      retryCount: 5,
      cacheTtlSeconds: 0
    })

    // Unique PNG payload for this test run (PNG header + random bytes)
    const pngPayload = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      crypto.randomBytes(64)
    ])

    const deviceA = new GitHubDedupUploader(config, {
      cache: new IndexCache({ ttlMs: 0, enableDiskCache: false }),
      pendingStore: new PendingRecoveryStore({ enableDiskPersistence: false })
    })
    const deviceB = new GitHubDedupUploader(config, {
      cache: new IndexCache({ ttlMs: 0, enableDiskCache: false }),
      pendingStore: new PendingRecoveryStore({ enableDiskPersistence: false })
    })

    const first = await deviceA.uploadBatch([
      { buffer: pngPayload, fileName: 'device-a.png', extname: '.png' }
    ])
    expect(first[0].uploaded).toBe(true)
    expect(first[0].deduplicated).toBe(false)

    const second = await deviceB.uploadBatch([
      { buffer: Buffer.from(pngPayload), fileName: 'device-b-renamed.png', extname: '.png' }
    ])
    expect(second[0].uploaded).toBe(false)
    expect(second[0].deduplicated).toBe(true)
    expect(second[0].url).toBe(first[0].url)
  })
})
