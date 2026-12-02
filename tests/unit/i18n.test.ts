import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PicGo } from 'picgo'
import { describe, expect, it } from 'vitest'
import plugin from '../../src/index'
import {
  ALIYUN_UPLOADER_ID,
  TCYUN_UPLOADER_ID,
  UPLOADER_ID,
  en,
  translate,
  zhCN,
  zhTW
} from '../../src/lib'

describe('Internationalization (i18n) Sync with PicGo', () => {
  it('provides complete and consistent translation keys across en, zh-CN, and zh-TW', () => {
    const enKeys = Object.keys(en).sort()
    expect(Object.keys(zhCN).sort()).toEqual(enKeys)
    expect(Object.keys(zhTW).sort()).toEqual(enKeys)
  })

  it('dynamically switches uploader name, config aliases, messages, and choices when PicGo language changes', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-i18n-'))
    const configPath = path.join(tmpDir, 'config.json')

    try {
      await fs.writeFile(configPath, JSON.stringify({ silent: true }), 'utf8')
      const picgo = new PicGo(configPath)
      picgo.pluginLoader.registerPlugin('picgo-plugin-hash-deduplication', plugin)

      const uploader = picgo.helper.uploader.get(UPLOADER_ID)!
      const aliyunUploader = picgo.helper.uploader.get(ALIYUN_UPLOADER_ID)!
      const tcyunUploader = picgo.helper.uploader.get(TCYUN_UPLOADER_ID)!
      expect(uploader).toBeDefined()
      expect(aliyunUploader).toBeDefined()
      expect(tcyunUploader).toBeDefined()

      // Default PicGo language: zh-CN
      picgo.i18n.setLanguage('zh-CN')
      expect(uploader.name).toBe(zhCN.GITHUB_DEDUP_UPLOADER_NAME)
      expect(aliyunUploader.name).toBe(zhCN.ALIYUN_DEDUP_UPLOADER_NAME)
      expect(tcyunUploader.name).toBe(zhCN.TCYUN_DEDUP_UPLOADER_NAME)
      const zhCnFields = uploader.config!(picgo)
      expect(zhCnFields.find((f) => f.name === 'owner')?.alias).toBe(zhCN.GITHUB_DEDUP_OWNER_ALIAS)
      expect(zhCnFields.find((f) => f.name === 'namingStrategy')?.choices?.[0]?.name).toBe(
        zhCN.GITHUB_DEDUP_NAMING_CHOICE_HASH_EXT
      )

      // Switch to English
      picgo.i18n.setLanguage('en')
      expect(uploader.name).toBe(en.GITHUB_DEDUP_UPLOADER_NAME)
      expect(aliyunUploader.name).toBe(en.ALIYUN_DEDUP_UPLOADER_NAME)
      expect(tcyunUploader.name).toBe(en.TCYUN_DEDUP_UPLOADER_NAME)
      const enFields = uploader.config!(picgo)
      expect(enFields.find((f) => f.name === 'owner')?.alias).toBe(en.GITHUB_DEDUP_OWNER_ALIAS)
      expect(enFields.find((f) => f.name === 'namingStrategy')?.choices?.[0]?.name).toBe(
        en.GITHUB_DEDUP_NAMING_CHOICE_HASH_EXT
      )

      // Switch to Traditional Chinese
      picgo.i18n.setLanguage('zh-TW')
      expect(uploader.name).toBe(zhTW.GITHUB_DEDUP_UPLOADER_NAME)
      const zhTwFields = uploader.config!(picgo)
      expect(zhTwFields.find((f) => f.name === 'owner')?.alias).toBe(zhTW.GITHUB_DEDUP_OWNER_ALIAS)

      // Interpolation check
      picgo.i18n.setLanguage('zh-CN')
      expect(
        translate(picgo, 'GITHUB_DEDUP_LOG_DEDUP_HIT', {
          hash: 'abcdef123456',
          path: 'images/abcdef.png'
        })
      ).toContain('命中去重索引（abcdef123456）')

      picgo.i18n.setLanguage('en')
      expect(
        translate(picgo, 'GITHUB_DEDUP_LOG_DEDUP_HIT', {
          hash: 'abcdef123456',
          path: 'images/abcdef.png'
        })
      ).toContain('Deduplication hit (abcdef123456)')
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true })
    }
  })
})
