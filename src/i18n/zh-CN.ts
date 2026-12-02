import type { LocaleDictionary } from './en'

export const zhCN: LocaleDictionary = {
  GITHUB_DEDUP_UPLOADER_NAME: 'GitHub 去重图床 (SHA-256)',
  ALIYUN_DEDUP_UPLOADER_NAME: '阿里云 OSS 去重图床 (SHA-256)',
  TCYUN_DEDUP_UPLOADER_NAME: '腾讯云 COS 去重图床 (SHA-256)',
  GITHUB_DEDUP_TOKEN_ALIAS: 'GitHub Token',
  GITHUB_DEDUP_TOKEN_MESSAGE: 'GitHub 个人访问令牌（需具备仓库 Contents 读写权限）',
  GITHUB_DEDUP_OWNER_ALIAS: '仓库所有者',
  GITHUB_DEDUP_OWNER_MESSAGE: 'GitHub 用户名或组织名（例如 octocat）',
  GITHUB_DEDUP_REPO_ALIAS: '仓库名',
  GITHUB_DEDUP_REPO_MESSAGE: '目标图床仓库名称（例如 image-bed）',
  GITHUB_DEDUP_BRANCH_ALIAS: '分支名',
  GITHUB_DEDUP_BRANCH_MESSAGE: '目标分支名称（默认：main）',
  GITHUB_DEDUP_IMAGE_DIR_ALIAS: '图片存储目录',
  GITHUB_DEDUP_IMAGE_DIR_MESSAGE: '仓库中保存图片的目录路径（默认：images）',
  GITHUB_DEDUP_INDEX_PATH_ALIAS: '哈希索引文件路径',
  GITHUB_DEDUP_INDEX_PATH_MESSAGE: '远程 SHA-256 哈希索引文件路径（默认：.picgo/index.json）',
  GITHUB_DEDUP_CDN_PREFIX_ALIAS: '自定义域名 / CDN 前缀',
  GITHUB_DEDUP_CDN_PREFIX_MESSAGE:
    '可选，自定义访问域名前缀（例如 https://cdn.jsdelivr.net/gh/owner/repo@main）',
  GITHUB_DEDUP_NAMING_STRATEGY_ALIAS: '文件命名策略',
  GITHUB_DEDUP_NAMING_STRATEGY_MESSAGE: '上传图片的文件命名规则',
  GITHUB_DEDUP_NAMING_CHOICE_HASH_EXT: 'SHA-256 + 原始扩展名 ({sha256}.{ext}) [推荐]',
  GITHUB_DEDUP_NAMING_CHOICE_HASH: '仅 SHA-256 哈希 ({sha256})',
  GITHUB_DEDUP_NAMING_CHOICE_ORIGINAL: '保留原始文件名 ({origin}.{ext})',
  GITHUB_DEDUP_NAMING_CHOICE_TEMPLATE: '自定义命名模板',
  GITHUB_DEDUP_NAMING_TEMPLATE_ALIAS: '自定义命名模板',
  GITHUB_DEDUP_NAMING_TEMPLATE_MESSAGE:
    '当命名策略为「自定义命名模板」时生效（支持：{sha256}、{sha256:16}、{shortHash}、{origin}、{ext}、{year}、{month}、{day}）',
  GITHUB_DEDUP_ENABLE_VERIFICATION_ALIAS: '复用前校验远程图片',
  GITHUB_DEDUP_ENABLE_VERIFICATION_MESSAGE:
    '命中去重索引时，先校验远程图片是否仍存在再复用链接',
  GITHUB_DEDUP_RETRY_COUNT_ALIAS: '冲突重试次数',
  GITHUB_DEDUP_RETRY_COUNT_MESSAGE:
    '并发更新索引发生 API 冲突时的最大重试次数（0-20，默认：5）',
  GITHUB_DEDUP_CACHE_TTL_ALIAS: '本地索引缓存时间（秒）',
  GITHUB_DEDUP_CACHE_TTL_MESSAGE:
    '本地索引缓存过期时间，单位秒（设为 0 禁用 TTL 缓存，默认：60）',
  GITHUB_DEDUP_UPLOAD_FAILED_TITLE: 'GitHub SHA-256 去重上传失败',
  GITHUB_DEDUP_LOG_DEDUP_HIT: '命中去重索引（${hash}），复用远程图片："${path}"。',
  GITHUB_DEDUP_LOG_RECOVERED_EXISTING:
    '检测到远程已存在相同内容但未入索引的图片 "${path}"，跳过重复上传并补录索引。',
  GITHUB_DEDUP_LOG_MISSING_REMOTE:
    '索引条目 ${hash} 指向的远程图片 "${path}" 已丢失，正在重新上传并修复索引。',
  GITHUB_DEDUP_LOG_RECOVERED_PENDING: '已自动恢复 ${count} 条待补偿的哈希索引记录。',
  GITHUB_DEDUP_LOG_PENDING_DEFERRED: '待补偿索引恢复已延后：${reason}',
  GITHUB_DEDUP_LOG_UPLOAD_RETRY:
    '图片 "${path}" 上传发生冲突/第 ${attempt} 次重试，${delayMs}ms 后重试...',
  GITHUB_DEDUP_LOG_INDEX_RETRY:
    '索引 "${path}" 更新发生冲突/第 ${attempt} 次重试（${reason}），${delayMs}ms 后重试...',
  ALIYUN_DEDUP_ACCESS_KEY_ID_ALIAS: 'AccessKeyId',
  ALIYUN_DEDUP_ACCESS_KEY_ID_MESSAGE: '阿里云 OSS 的 AccessKeyId',
  ALIYUN_DEDUP_ACCESS_KEY_SECRET_ALIAS: 'AccessKeySecret',
  ALIYUN_DEDUP_ACCESS_KEY_SECRET_MESSAGE: '阿里云 OSS 的 AccessKeySecret',
  ALIYUN_DEDUP_BUCKET_ALIAS: '存储空间名 (Bucket)',
  ALIYUN_DEDUP_BUCKET_MESSAGE: '阿里云 OSS 存储空间名称（例如 my-images）',
  ALIYUN_DEDUP_AREA_ALIAS: '存储区域代号',
  ALIYUN_DEDUP_AREA_MESSAGE: '阿里云 OSS 地域节点代号（例如 oss-cn-hangzhou）',
  ALIYUN_DEDUP_ENDPOINT_ALIAS: '自定义 Endpoint',
  ALIYUN_DEDUP_ENDPOINT_MESSAGE:
    '可选，自定义 OSS 接入域名（填写后优先于存储区域代号，例如 oss-cn-hangzhou.aliyuncs.com）',
  ALIYUN_DEDUP_OPTIONS_ALIAS: '图片处理后缀',
  ALIYUN_DEDUP_OPTIONS_MESSAGE:
    '可选，追加到图片链接后的样式/处理参数（例如 ?x-oss-process=image/format,webp）',
  ALIYUN_DEDUP_UPLOAD_FAILED_TITLE: '阿里云 OSS SHA-256 去重上传失败',
  TCYUN_DEDUP_SECRET_ID_ALIAS: 'SecretId',
  TCYUN_DEDUP_SECRET_ID_MESSAGE: '腾讯云 COS 的 SecretId',
  TCYUN_DEDUP_SECRET_KEY_ALIAS: 'SecretKey',
  TCYUN_DEDUP_SECRET_KEY_MESSAGE: '腾讯云 COS 的 SecretKey',
  TCYUN_DEDUP_BUCKET_ALIAS: '存储桶名 (Bucket)',
  TCYUN_DEDUP_BUCKET_MESSAGE: '腾讯云 COS 存储桶名称（例如 my-images-1250000000 或 my-images）',
  TCYUN_DEDUP_APP_ID_ALIAS: 'AppId',
  TCYUN_DEDUP_APP_ID_MESSAGE: '可选，腾讯云账号 AppId（若存储桶名未带 -AppId 后缀会自动拼接）',
  TCYUN_DEDUP_AREA_ALIAS: '存储区域',
  TCYUN_DEDUP_AREA_MESSAGE: '腾讯云 COS 所属地域（例如 ap-guangzhou、ap-shanghai）',
  TCYUN_DEDUP_ENDPOINT_ALIAS: '自定义 Endpoint',
  TCYUN_DEDUP_ENDPOINT_MESSAGE: '可选，自定义 COS 接入域名（填写后优先于存储区域）',
  TCYUN_DEDUP_OPTIONS_ALIAS: '图片处理后缀',
  TCYUN_DEDUP_OPTIONS_MESSAGE:
    '可选，追加到图片链接后的万象/处理参数（例如 ?imageMogr2/format/webp）',
  TCYUN_DEDUP_UPLOAD_FAILED_TITLE: '腾讯云 COS SHA-256 去重上传失败'
}
