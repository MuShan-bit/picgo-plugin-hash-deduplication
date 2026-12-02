export const en = {
  GITHUB_DEDUP_UPLOADER_NAME: 'GitHub (SHA-256 Dedup)',
  ALIYUN_DEDUP_UPLOADER_NAME: 'Aliyun OSS (SHA-256 Dedup)',
  TCYUN_DEDUP_UPLOADER_NAME: 'Tencent COS (SHA-256 Dedup)',
  GITHUB_DEDUP_TOKEN_ALIAS: 'GitHub Token',
  GITHUB_DEDUP_TOKEN_MESSAGE: 'GitHub Personal Access Token (requires Contents read/write permission)',
  GITHUB_DEDUP_OWNER_ALIAS: 'Repository Owner',
  GITHUB_DEDUP_OWNER_MESSAGE: 'GitHub username or organization name (e.g. octocat)',
  GITHUB_DEDUP_REPO_ALIAS: 'Repository Name',
  GITHUB_DEDUP_REPO_MESSAGE: 'Target GitHub repository name (e.g. image-bed)',
  GITHUB_DEDUP_BRANCH_ALIAS: 'Branch',
  GITHUB_DEDUP_BRANCH_MESSAGE: 'Target branch name (default: main)',
  GITHUB_DEDUP_IMAGE_DIR_ALIAS: 'Image Directory',
  GITHUB_DEDUP_IMAGE_DIR_MESSAGE: 'Directory in repository to store uploaded images (default: images)',
  GITHUB_DEDUP_INDEX_PATH_ALIAS: 'Index File Path',
  GITHUB_DEDUP_INDEX_PATH_MESSAGE: 'Remote SHA-256 hash index path (default: .picgo/index.json)',
  GITHUB_DEDUP_CDN_PREFIX_ALIAS: 'CDN Prefix',
  GITHUB_DEDUP_CDN_PREFIX_MESSAGE:
    'Optional custom URL/CDN prefix (e.g. https://cdn.jsdelivr.net/gh/owner/repo@main)',
  GITHUB_DEDUP_NAMING_STRATEGY_ALIAS: 'Naming Strategy',
  GITHUB_DEDUP_NAMING_STRATEGY_MESSAGE: 'File naming strategy for uploaded images',
  GITHUB_DEDUP_NAMING_CHOICE_HASH_EXT: 'SHA-256 + Extension ({sha256}.{ext}) [Recommended]',
  GITHUB_DEDUP_NAMING_CHOICE_HASH: 'SHA-256 Hash Only ({sha256})',
  GITHUB_DEDUP_NAMING_CHOICE_ORIGINAL: 'Original Filename ({origin}.{ext})',
  GITHUB_DEDUP_NAMING_CHOICE_TEMPLATE: 'Custom Naming Template',
  GITHUB_DEDUP_NAMING_TEMPLATE_ALIAS: 'Custom Naming Template',
  GITHUB_DEDUP_NAMING_TEMPLATE_MESSAGE:
    'Template when Naming Strategy is "template" (tokens: {sha256}, {sha256:16}, {shortHash}, {origin}, {ext}, {year}, {month}, {day})',
  GITHUB_DEDUP_ENABLE_VERIFICATION_ALIAS: 'Enable Verification',
  GITHUB_DEDUP_ENABLE_VERIFICATION_MESSAGE:
    'Verify that referenced remote image still exists before reusing cached URL',
  GITHUB_DEDUP_RETRY_COUNT_ALIAS: 'Retry Count',
  GITHUB_DEDUP_RETRY_COUNT_MESSAGE:
    'API conflict retry count for concurrent index updates (0-20, default: 5)',
  GITHUB_DEDUP_CACHE_TTL_ALIAS: 'Index Cache TTL (seconds)',
  GITHUB_DEDUP_CACHE_TTL_MESSAGE:
    'Local index cache expiration time in seconds (0 disables TTL cache, default: 60)',
  GITHUB_DEDUP_UPLOAD_FAILED_TITLE: 'GitHub SHA-256 Dedup Upload Failed',
  GITHUB_DEDUP_LOG_DEDUP_HIT: 'Deduplication hit (${hash}): reusing "${path}".',
  GITHUB_DEDUP_LOG_RECOVERED_EXISTING:
    'Found existing unindexed identical image at "${path}"; reusing without re-uploading.',
  GITHUB_DEDUP_LOG_MISSING_REMOTE:
    'Index entry for ${hash} references missing image "${path}". Re-uploading and repairing index.',
  GITHUB_DEDUP_LOG_RECOVERED_PENDING: 'Recovered ${count} previously pending hash index entries.',
  GITHUB_DEDUP_LOG_PENDING_DEFERRED: 'Pending index reconciliation deferred: ${reason}',
  GITHUB_DEDUP_LOG_UPLOAD_RETRY:
    'Image upload conflict/retry #${attempt} for "${path}". Retrying in ${delayMs}ms...',
  GITHUB_DEDUP_LOG_INDEX_RETRY:
    'Index update conflict/retry #${attempt} for "${path}" (${reason}). Retrying in ${delayMs}ms...',
  ALIYUN_DEDUP_ACCESS_KEY_ID_ALIAS: 'AccessKeyId',
  ALIYUN_DEDUP_ACCESS_KEY_ID_MESSAGE: 'Aliyun OSS AccessKeyId',
  ALIYUN_DEDUP_ACCESS_KEY_SECRET_ALIAS: 'AccessKeySecret',
  ALIYUN_DEDUP_ACCESS_KEY_SECRET_MESSAGE: 'Aliyun OSS AccessKeySecret',
  ALIYUN_DEDUP_BUCKET_ALIAS: 'Bucket',
  ALIYUN_DEDUP_BUCKET_MESSAGE: 'Aliyun OSS bucket name (e.g. my-images)',
  ALIYUN_DEDUP_AREA_ALIAS: 'Region / Area',
  ALIYUN_DEDUP_AREA_MESSAGE: 'Aliyun OSS region code (e.g. oss-cn-hangzhou)',
  ALIYUN_DEDUP_ENDPOINT_ALIAS: 'Custom Endpoint',
  ALIYUN_DEDUP_ENDPOINT_MESSAGE:
    'Optional custom OSS endpoint (overrides Region / Area, e.g. oss-cn-hangzhou.aliyuncs.com)',
  ALIYUN_DEDUP_OPTIONS_ALIAS: 'URL Suffix / Image Options',
  ALIYUN_DEDUP_OPTIONS_MESSAGE:
    'Optional URL query/style suffix appended to image URLs (e.g. ?x-oss-process=image/format,webp)',
  ALIYUN_DEDUP_UPLOAD_FAILED_TITLE: 'Aliyun OSS SHA-256 Dedup Upload Failed',
  TCYUN_DEDUP_SECRET_ID_ALIAS: 'SecretId',
  TCYUN_DEDUP_SECRET_ID_MESSAGE: 'Tencent Cloud COS SecretId',
  TCYUN_DEDUP_SECRET_KEY_ALIAS: 'SecretKey',
  TCYUN_DEDUP_SECRET_KEY_MESSAGE: 'Tencent Cloud COS SecretKey',
  TCYUN_DEDUP_BUCKET_ALIAS: 'Bucket',
  TCYUN_DEDUP_BUCKET_MESSAGE: 'Tencent COS bucket name (e.g. my-images-1250000000 or my-images)',
  TCYUN_DEDUP_APP_ID_ALIAS: 'AppId',
  TCYUN_DEDUP_APP_ID_MESSAGE:
    'Optional Tencent Cloud AppId (auto-appended to Bucket if not already suffixed)',
  TCYUN_DEDUP_AREA_ALIAS: 'Region / Area',
  TCYUN_DEDUP_AREA_MESSAGE: 'Tencent COS region code (e.g. ap-guangzhou, ap-shanghai)',
  TCYUN_DEDUP_ENDPOINT_ALIAS: 'Custom Endpoint',
  TCYUN_DEDUP_ENDPOINT_MESSAGE: 'Optional custom COS endpoint (overrides Region / Area)',
  TCYUN_DEDUP_OPTIONS_ALIAS: 'URL Suffix / Image Options',
  TCYUN_DEDUP_OPTIONS_MESSAGE:
    'Optional URL query/processing suffix appended to image URLs (e.g. ?imageMogr2/format/webp)',
  TCYUN_DEDUP_UPLOAD_FAILED_TITLE: 'Tencent COS SHA-256 Dedup Upload Failed'
} as const

export type LocaleKey = keyof typeof en
export type LocaleDictionary = Record<LocaleKey, string>
