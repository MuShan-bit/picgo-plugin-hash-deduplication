import type { IPicGo, IPicGoPlugin, IPicGoPluginInterface } from 'picgo'
import {
  ALIYUN_UPLOADER_ID,
  TCYUN_UPLOADER_ID,
  UPLOADER_ID,
  getAliyunConfigSchema,
  getPluginConfigSchema,
  getTcyunConfigSchema
} from './config'
import { registerPluginLocales, translate } from './i18n'
import {
  handleAliyunPicGoUpload,
  handlePicGoUpload,
  handleTcyunPicGoUpload
} from './uploader'

/**
 * PicGo plugin entry point.
 *
 * Registers three SHA-256 deduplicated uploaders:
 * - `github-dedup`: GitHub repository image hosting
 * - `aliyun-dedup`: Aliyun OSS
 * - `tcyun-dedup`: Tencent Cloud COS
 *
 * Uses TypeScript `export =` so CommonJS `require('picgo-plugin-hash-deduplication')(ctx)`
 * matches PicGo-Core's `PluginLoader` contract directly.
 */
const plugin: IPicGoPlugin = (ctx: IPicGo): IPicGoPluginInterface => {
  registerPluginLocales(ctx)

  const register = (registerCtx: IPicGo = ctx): void => {
    registerPluginLocales(registerCtx)

    registerCtx.helper.uploader.register(UPLOADER_ID, {
      get name() {
        return translate(registerCtx, 'GITHUB_DEDUP_UPLOADER_NAME')
      },
      handle: handlePicGoUpload,
      config: getPluginConfigSchema
    })

    registerCtx.helper.uploader.register(ALIYUN_UPLOADER_ID, {
      get name() {
        return translate(registerCtx, 'ALIYUN_DEDUP_UPLOADER_NAME')
      },
      handle: handleAliyunPicGoUpload,
      config: getAliyunConfigSchema
    })

    registerCtx.helper.uploader.register(TCYUN_UPLOADER_ID, {
      get name() {
        return translate(registerCtx, 'TCYUN_DEDUP_UPLOADER_NAME')
      },
      handle: handleTcyunPicGoUpload,
      config: getTcyunConfigSchema
    })
  }

  return {
    register,
    uploader: UPLOADER_ID
  }
}

export = plugin
