import type { LocaleDictionary } from './en'

export const zhTW: LocaleDictionary = {
  GITHUB_DEDUP_UPLOADER_NAME: 'GitHub 去重圖床 (SHA-256)',
  ALIYUN_DEDUP_UPLOADER_NAME: '阿里雲 OSS 去重圖床 (SHA-256)',
  TCYUN_DEDUP_UPLOADER_NAME: '騰訊雲 COS 去重圖床 (SHA-256)',
  GITHUB_DEDUP_TOKEN_ALIAS: 'GitHub Token',
  GITHUB_DEDUP_TOKEN_MESSAGE: 'GitHub 個人存取權杖（需具備儲存庫 Contents 讀寫權限）',
  GITHUB_DEDUP_OWNER_ALIAS: '儲存庫擁有者',
  GITHUB_DEDUP_OWNER_MESSAGE: 'GitHub 使用者名稱或組織名稱（例如 octocat）',
  GITHUB_DEDUP_REPO_ALIAS: '儲存庫名稱',
  GITHUB_DEDUP_REPO_MESSAGE: '目標圖床儲存庫名稱（例如 image-bed）',
  GITHUB_DEDUP_BRANCH_ALIAS: '分支名稱',
  GITHUB_DEDUP_BRANCH_MESSAGE: '目標分支名稱（預設：main）',
  GITHUB_DEDUP_IMAGE_DIR_ALIAS: '圖片儲存目錄',
  GITHUB_DEDUP_IMAGE_DIR_MESSAGE: '儲存庫中存放圖片的目錄路徑（預設：images）',
  GITHUB_DEDUP_INDEX_PATH_ALIAS: '雜湊索引檔案路徑',
  GITHUB_DEDUP_INDEX_PATH_MESSAGE: '遠端 SHA-256 雜湊索引檔案路徑（預設：.picgo/index.json）',
  GITHUB_DEDUP_CDN_PREFIX_ALIAS: '自訂網域 / CDN 前綴',
  GITHUB_DEDUP_CDN_PREFIX_MESSAGE:
    '選填，自訂存取網域前綴（例如 https://cdn.jsdelivr.net/gh/owner/repo@main）',
  GITHUB_DEDUP_NAMING_STRATEGY_ALIAS: '檔案命名策略',
  GITHUB_DEDUP_NAMING_STRATEGY_MESSAGE: '上傳圖片的檔案命名規則',
  GITHUB_DEDUP_NAMING_CHOICE_HASH_EXT: 'SHA-256 + 原始副檔名 ({sha256}.{ext}) [推薦]',
  GITHUB_DEDUP_NAMING_CHOICE_HASH: '僅 SHA-256 雜湊 ({sha256})',
  GITHUB_DEDUP_NAMING_CHOICE_ORIGINAL: '保留原始檔名 ({origin}.{ext})',
  GITHUB_DEDUP_NAMING_CHOICE_TEMPLATE: '自訂命名範本',
  GITHUB_DEDUP_NAMING_TEMPLATE_ALIAS: '自訂命名範本',
  GITHUB_DEDUP_NAMING_TEMPLATE_MESSAGE:
    '當命名策略為「自訂命名範本」時生效（支援：{sha256}、{sha256:16}、{shortHash}、{origin}、{ext}、{year}、{month}、{day}）',
  GITHUB_DEDUP_ENABLE_VERIFICATION_ALIAS: '複用前驗證遠端圖片',
  GITHUB_DEDUP_ENABLE_VERIFICATION_MESSAGE:
    '命中去重索引時，先驗證遠端圖片是否仍存在再複用連結',
  GITHUB_DEDUP_RETRY_COUNT_ALIAS: '衝突重試次數',
  GITHUB_DEDUP_RETRY_COUNT_MESSAGE:
    '並行更新索引發生 API 衝突時的最大重試次數（0-20，預設：5）',
  GITHUB_DEDUP_CACHE_TTL_ALIAS: '本機索引快取時間（秒）',
  GITHUB_DEDUP_CACHE_TTL_MESSAGE:
    '本機索引快取過期時間，單位秒（設為 0 停用 TTL 快取，預設：60）',
  GITHUB_DEDUP_UPLOAD_FAILED_TITLE: 'GitHub SHA-256 去重上傳失敗',
  GITHUB_DEDUP_LOG_DEDUP_HIT: '命中去重索引（${hash}），複用遠端圖片：「${path}」。',
  GITHUB_DEDUP_LOG_RECOVERED_EXISTING:
    '偵測到遠端已存在相同內容但未入索引的圖片「${path}」，跳過重複上傳並補錄索引。',
  GITHUB_DEDUP_LOG_MISSING_REMOTE:
    '索引項目 ${hash} 指向的遠端圖片「${path}」已遺失，正在重新上傳並修復索引。',
  GITHUB_DEDUP_LOG_RECOVERED_PENDING: '已自動恢復 ${count} 筆待補償的雜湊索引記錄。',
  GITHUB_DEDUP_LOG_PENDING_DEFERRED: '待補償索引恢復已延後：${reason}',
  GITHUB_DEDUP_LOG_UPLOAD_RETRY:
    '圖片「${path}」上傳發生衝突/第 ${attempt} 次重試，${delayMs}ms 後重試...',
  GITHUB_DEDUP_LOG_INDEX_RETRY:
    '索引「${path}」更新發生衝突/第 ${attempt} 次重試（${reason}），${delayMs}ms 後重試...',
  ALIYUN_DEDUP_ACCESS_KEY_ID_ALIAS: 'AccessKeyId',
  ALIYUN_DEDUP_ACCESS_KEY_ID_MESSAGE: '阿里雲 OSS 的 AccessKeyId',
  ALIYUN_DEDUP_ACCESS_KEY_SECRET_ALIAS: 'AccessKeySecret',
  ALIYUN_DEDUP_ACCESS_KEY_SECRET_MESSAGE: '阿里雲 OSS 的 AccessKeySecret',
  ALIYUN_DEDUP_BUCKET_ALIAS: '儲存空間名稱 (Bucket)',
  ALIYUN_DEDUP_BUCKET_MESSAGE: '阿里雲 OSS 儲存空間名稱（例如 my-images）',
  ALIYUN_DEDUP_AREA_ALIAS: '儲存區域代號',
  ALIYUN_DEDUP_AREA_MESSAGE: '阿里雲 OSS 區域節點代號（例如 oss-cn-hangzhou）',
  ALIYUN_DEDUP_ENDPOINT_ALIAS: '自訂 Endpoint',
  ALIYUN_DEDUP_ENDPOINT_MESSAGE:
    '選填，自訂 OSS 存取網域（填寫後優先於儲存區域代號，例如 oss-cn-hangzhou.aliyuncs.com）',
  ALIYUN_DEDUP_OPTIONS_ALIAS: '圖片處理後綴',
  ALIYUN_DEDUP_OPTIONS_MESSAGE:
    '選填，附加於圖片連結後的樣式/處理參數（例如 ?x-oss-process=image/format,webp）',
  ALIYUN_DEDUP_UPLOAD_FAILED_TITLE: '阿里雲 OSS SHA-256 去重上傳失敗',
  TCYUN_DEDUP_SECRET_ID_ALIAS: 'SecretId',
  TCYUN_DEDUP_SECRET_ID_MESSAGE: '騰訊雲 COS 的 SecretId',
  TCYUN_DEDUP_SECRET_KEY_ALIAS: 'SecretKey',
  TCYUN_DEDUP_SECRET_KEY_MESSAGE: '騰訊雲 COS 的 SecretKey',
  TCYUN_DEDUP_BUCKET_ALIAS: '儲存桶名稱 (Bucket)',
  TCYUN_DEDUP_BUCKET_MESSAGE: '騰訊雲 COS 儲存桶名稱（例如 my-images-1250000000 或 my-images）',
  TCYUN_DEDUP_APP_ID_ALIAS: 'AppId',
  TCYUN_DEDUP_APP_ID_MESSAGE: '選填，騰訊雲帳號 AppId（若儲存桶名稱未帶 -AppId 後綴會自動拼接）',
  TCYUN_DEDUP_AREA_ALIAS: '儲存區域',
  TCYUN_DEDUP_AREA_MESSAGE: '騰訊雲 COS 所屬區域（例如 ap-guangzhou、ap-shanghai）',
  TCYUN_DEDUP_ENDPOINT_ALIAS: '自訂 Endpoint',
  TCYUN_DEDUP_ENDPOINT_MESSAGE: '選填，自訂 COS 存取網域（填寫後優先於儲存區域）',
  TCYUN_DEDUP_OPTIONS_ALIAS: '圖片處理後綴',
  TCYUN_DEDUP_OPTIONS_MESSAGE:
    '選填，附加於圖片連結後的處理參數（例如 ?imageMogr2/format/webp）',
  TCYUN_DEDUP_UPLOAD_FAILED_TITLE: '騰訊雲 COS SHA-256 去重上傳失敗'
}
