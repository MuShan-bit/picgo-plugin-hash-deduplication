import type { IPicGo, IPluginConfig } from 'picgo'
import { registerPluginLocales, translate } from './i18n'
import { ConfigurationError } from './utils/errors'
import { NamingStrategy, normalizeRepoPath } from './utils/naming'

export const UPLOADER_ID = 'github-dedup'
export const CONFIG_KEY = `picBed.${UPLOADER_ID}`

export const ALIYUN_UPLOADER_ID = 'aliyun-dedup'
export const ALIYUN_CONFIG_KEY = `picBed.${ALIYUN_UPLOADER_ID}`

export const TCYUN_UPLOADER_ID = 'tcyun-dedup'
export const TCYUN_CONFIG_KEY = `picBed.${TCYUN_UPLOADER_ID}`

export interface RawSharedDedupConfig {
  imageDir?: unknown
  indexPath?: unknown
  cdnPrefix?: unknown
  namingStrategy?: unknown
  namingTemplate?: unknown
  enableVerification?: unknown
  retryCount?: unknown
  cacheTtlSeconds?: unknown
  timeoutMs?: unknown
}

export interface ResolvedSharedDedupConfig {
  imageDir: string
  indexPath: string
  cdnPrefix?: string
  namingStrategy: NamingStrategy
  namingTemplate: string
  enableVerification: boolean
  retryCount: number
  cacheTtlSeconds: number
  timeoutMs: number
}

export interface RawGitHubDedupConfig extends RawSharedDedupConfig {
  token?: unknown
  owner?: unknown
  repo?: unknown
  branch?: unknown
  apiBaseUrl?: unknown
}

export interface ResolvedGitHubDedupConfig extends ResolvedSharedDedupConfig {
  token: string
  owner: string
  repo: string
  branch: string
  apiBaseUrl: string
}

export interface RawAliyunDedupConfig extends RawSharedDedupConfig {
  accessKeyId?: unknown
  accessKeySecret?: unknown
  bucket?: unknown
  area?: unknown
  endpoint?: unknown
  options?: unknown
}

export interface ResolvedAliyunDedupConfig extends ResolvedSharedDedupConfig {
  accessKeyId: string
  accessKeySecret: string
  bucket: string
  area: string
  endpoint?: string
  options?: string
}

export interface RawTcyunDedupConfig extends RawSharedDedupConfig {
  secretId?: unknown
  secretKey?: unknown
  bucket?: unknown
  appId?: unknown
  area?: unknown
  endpoint?: unknown
  options?: unknown
}

export interface ResolvedTcyunDedupConfig extends ResolvedSharedDedupConfig {
  secretId: string
  secretKey: string
  bucket: string
  appId?: string
  area: string
  endpoint?: string
  options?: string
}

export const DEFAULT_CONFIG = {
  branch: 'main',
  imageDir: 'images',
  indexPath: '.picgo/index.json',
  cdnPrefix: '',
  namingStrategy: 'hash-ext' as NamingStrategy,
  namingTemplate: '{sha256}.{ext}',
  enableVerification: true,
  retryCount: 5,
  cacheTtlSeconds: 60,
  timeoutMs: 15000,
  apiBaseUrl: 'https://api.github.com'
}

const VALID_NAMING_STRATEGIES: ReadonlySet<string> = new Set([
  'hash-ext',
  'hash',
  'original',
  'template'
])

const GITHUB_SEGMENT_REGEX = /^[a-zA-Z0-9._-]+$/
const BUCKET_NAME_REGEX = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/
const REGION_CODE_REGEX = /^[a-zA-Z0-9-]+$/

function parseOptionalString(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim()
  }
  return ''
}

function parseBoolean(value: unknown, defaultValue: boolean, fieldName: string): boolean {
  if (value === undefined || value === null || value === '') {
    return defaultValue
  }
  if (typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase()
    if (lower === 'true' || lower === '1' || lower === 'yes') {
      return true
    }
    if (lower === 'false' || lower === '0' || lower === 'no') {
      return false
    }
  }
  throw new ConfigurationError(`Invalid boolean value for "${fieldName}": "${String(value)}".`, {
    field: fieldName
  })
}

function parseInteger(
  value: unknown,
  defaultValue: number,
  fieldName: string,
  min: number,
  max: number
): number {
  if (value === undefined || value === null || value === '') {
    return defaultValue
  }
  const parsed = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new ConfigurationError(
      `Invalid value for "${fieldName}": must be an integer between ${min} and ${max}.`,
      { field: fieldName, value }
    )
  }
  return parsed
}

function validateHttpUrl(value: string, fieldName: string): void {
  const testUrl = value
    .replace(/\{owner\}/g, 'owner')
    .replace(/\{repo\}/g, 'repo')
    .replace(/\{branch\}/g, 'main')
    .replace(/\{bucket\}/g, 'bucket')
    .replace(/\{area\}/g, 'region')
    .replace(/\{path\}/g, 'images/test.png')

  let parsed: URL
  try {
    parsed = new URL(testUrl)
  } catch {
    throw new ConfigurationError(
      `Invalid URL for "${fieldName}": "${value}". Provide a valid http:// or https:// URL.`,
      { field: fieldName }
    )
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigurationError(
      `Invalid protocol for "${fieldName}": "${parsed.protocol}". Only http:// and https:// are supported.`,
      { field: fieldName }
    )
  }
}

function validateOptionalEndpoint(rawEndpoint: string, fieldName: string): string | undefined {
  if (!rawEndpoint) {
    return undefined
  }
  const withProtocol = /^https?:\/\//i.test(rawEndpoint) ? rawEndpoint : `https://${rawEndpoint}`
  validateHttpUrl(withProtocol, fieldName)
  return rawEndpoint.replace(/\/+$/, '')
}

function parseSharedDedupConfig(input: RawSharedDedupConfig): ResolvedSharedDedupConfig {
  const rawImageDir =
    input.imageDir === undefined || input.imageDir === null
      ? DEFAULT_CONFIG.imageDir
      : parseOptionalString(input.imageDir)
  const imageDir = normalizeRepoPath(rawImageDir)
  if (!imageDir) {
    throw new ConfigurationError('Image Directory ("imageDir") is required (e.g. "images").', {
      field: 'imageDir'
    })
  }

  const rawIndexPath = parseOptionalString(input.indexPath) || DEFAULT_CONFIG.indexPath
  const indexPath = normalizeRepoPath(rawIndexPath)
  if (!indexPath || !indexPath.endsWith('.json')) {
    throw new ConfigurationError(
      `Invalid Index File Path "${rawIndexPath}". It must be a valid relative JSON path such as ".picgo/index.json".`,
      { field: 'indexPath' }
    )
  }

  const cdnPrefix = parseOptionalString(input.cdnPrefix)
  if (cdnPrefix) {
    validateHttpUrl(cdnPrefix, 'cdnPrefix')
  }

  const rawStrategy = parseOptionalString(input.namingStrategy) || DEFAULT_CONFIG.namingStrategy
  if (!VALID_NAMING_STRATEGIES.has(rawStrategy)) {
    throw new ConfigurationError(
      `Invalid Naming Strategy "${rawStrategy}". Supported values: hash-ext, hash, original, template.`,
      { field: 'namingStrategy' }
    )
  }
  const namingStrategy = rawStrategy as NamingStrategy

  const namingTemplate =
    parseOptionalString(input.namingTemplate) || DEFAULT_CONFIG.namingTemplate
  if (namingStrategy === 'template' && !namingTemplate) {
    throw new ConfigurationError(
      'Custom Naming Template ("namingTemplate") cannot be empty when Naming Strategy is "template".',
      { field: 'namingTemplate' }
    )
  }

  const enableVerification = parseBoolean(
    input.enableVerification,
    DEFAULT_CONFIG.enableVerification,
    'enableVerification'
  )

  const retryCount = parseInteger(
    input.retryCount,
    DEFAULT_CONFIG.retryCount,
    'retryCount',
    0,
    20
  )

  const cacheTtlSeconds = parseInteger(
    input.cacheTtlSeconds,
    DEFAULT_CONFIG.cacheTtlSeconds,
    'cacheTtlSeconds',
    0,
    86400
  )

  const timeoutMs = parseInteger(
    input.timeoutMs,
    DEFAULT_CONFIG.timeoutMs,
    'timeoutMs',
    1000,
    120000
  )

  return {
    imageDir,
    indexPath,
    cdnPrefix: cdnPrefix || undefined,
    namingStrategy,
    namingTemplate,
    enableVerification,
    retryCount,
    cacheTtlSeconds,
    timeoutMs
  }
}

/**
 * Validates and normalizes GitHub deduplication uploader configuration.
 */
export function parseAndValidateConfig(raw: unknown): ResolvedGitHubDedupConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigurationError(
      `Missing configuration for "${UPLOADER_ID}". Configure GitHub Token, Repository Owner, Repository Name, and Branch in PicGo settings.`
    )
  }

  const input = raw as RawGitHubDedupConfig

  const token = parseOptionalString(input.token)
  if (!token) {
    throw new ConfigurationError('GitHub Token ("token") is required.', { field: 'token' })
  }
  if (/\s/.test(token)) {
    throw new ConfigurationError('GitHub Token ("token") must not contain whitespace.', {
      field: 'token'
    })
  }

  const owner = parseOptionalString(input.owner)
  if (!owner) {
    throw new ConfigurationError('Repository Owner ("owner") is required.', { field: 'owner' })
  }
  if (!GITHUB_SEGMENT_REGEX.test(owner)) {
    throw new ConfigurationError(
      `Invalid Repository Owner "${owner}". Use only letters, numbers, ".", "_", or "-".`,
      { field: 'owner' }
    )
  }

  const repo = parseOptionalString(input.repo)
  if (!repo) {
    throw new ConfigurationError('Repository Name ("repo") is required.', { field: 'repo' })
  }
  if (!GITHUB_SEGMENT_REGEX.test(repo)) {
    throw new ConfigurationError(
      `Invalid Repository Name "${repo}". Use only letters, numbers, ".", "_", or "-".`,
      { field: 'repo' }
    )
  }

  const branch = parseOptionalString(input.branch) || DEFAULT_CONFIG.branch
  if (!branch || /\s/.test(branch) || branch.includes('..')) {
    throw new ConfigurationError(`Invalid Branch name "${branch}".`, { field: 'branch' })
  }

  const shared = parseSharedDedupConfig(input)

  const apiBaseUrl = parseOptionalString(input.apiBaseUrl) || DEFAULT_CONFIG.apiBaseUrl
  validateHttpUrl(apiBaseUrl, 'apiBaseUrl')

  return {
    ...shared,
    token,
    owner,
    repo,
    branch,
    apiBaseUrl: apiBaseUrl.replace(/\/+$/, '')
  }
}

/**
 * Validates and normalizes Aliyun OSS deduplication uploader configuration.
 */
export function parseAndValidateAliyunConfig(raw: unknown): ResolvedAliyunDedupConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigurationError(
      `Missing configuration for "${ALIYUN_UPLOADER_ID}". Configure AccessKeyId, AccessKeySecret, Bucket, and Region/Area in PicGo settings.`
    )
  }

  const input = raw as RawAliyunDedupConfig

  const accessKeyId = parseOptionalString(input.accessKeyId)
  if (!accessKeyId || /\s/.test(accessKeyId)) {
    throw new ConfigurationError('Aliyun OSS AccessKeyId ("accessKeyId") is required and must not contain whitespace.', {
      field: 'accessKeyId'
    })
  }

  const accessKeySecret = parseOptionalString(input.accessKeySecret)
  if (!accessKeySecret || /\s/.test(accessKeySecret)) {
    throw new ConfigurationError('Aliyun OSS AccessKeySecret ("accessKeySecret") is required and must not contain whitespace.', {
      field: 'accessKeySecret'
    })
  }

  const bucket = parseOptionalString(input.bucket)
  if (!bucket || !BUCKET_NAME_REGEX.test(bucket)) {
    throw new ConfigurationError(
      `Invalid Aliyun OSS Bucket "${bucket}". Must be 3-63 lowercase letters, digits, or hyphens.`,
      { field: 'bucket' }
    )
  }

  const endpoint = validateOptionalEndpoint(parseOptionalString(input.endpoint), 'endpoint')
  const area = parseOptionalString(input.area)
  if (!area && !endpoint) {
    throw new ConfigurationError(
      'Aliyun OSS Region/Area ("area", e.g. "oss-cn-hangzhou") or Custom Endpoint ("endpoint") is required.',
      { field: 'area' }
    )
  }
  if (area && !REGION_CODE_REGEX.test(area)) {
    throw new ConfigurationError(
      `Invalid Aliyun OSS Region/Area "${area}". Example: "oss-cn-hangzhou".`,
      { field: 'area' }
    )
  }

  const options = parseOptionalString(input.options) || undefined
  const shared = parseSharedDedupConfig(input)

  return {
    ...shared,
    accessKeyId,
    accessKeySecret,
    bucket,
    area: area || 'custom',
    endpoint,
    options
  }
}

/**
 * Validates and normalizes Tencent Cloud COS deduplication uploader configuration.
 */
export function parseAndValidateTcyunConfig(raw: unknown): ResolvedTcyunDedupConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigurationError(
      `Missing configuration for "${TCYUN_UPLOADER_ID}". Configure SecretId, SecretKey, Bucket, and Region/Area in PicGo settings.`
    )
  }

  const input = raw as RawTcyunDedupConfig

  const secretId = parseOptionalString(input.secretId)
  if (!secretId || /\s/.test(secretId)) {
    throw new ConfigurationError('Tencent COS SecretId ("secretId") is required and must not contain whitespace.', {
      field: 'secretId'
    })
  }

  const secretKey = parseOptionalString(input.secretKey)
  if (!secretKey || /\s/.test(secretKey)) {
    throw new ConfigurationError('Tencent COS SecretKey ("secretKey") is required and must not contain whitespace.', {
      field: 'secretKey'
    })
  }

  const bucket = parseOptionalString(input.bucket)
  if (!bucket || !BUCKET_NAME_REGEX.test(bucket)) {
    throw new ConfigurationError(
      `Invalid Tencent COS Bucket "${bucket}". Example: "my-images-1250000000".`,
      { field: 'bucket' }
    )
  }

  const appId = parseOptionalString(input.appId) || undefined
  if (appId && !/^\d+$/.test(appId)) {
    throw new ConfigurationError(`Invalid Tencent Cloud AppId "${appId}". Must contain digits only.`, {
      field: 'appId'
    })
  }

  const endpoint = validateOptionalEndpoint(parseOptionalString(input.endpoint), 'endpoint')
  const area = parseOptionalString(input.area)
  if (!area && !endpoint) {
    throw new ConfigurationError(
      'Tencent COS Region/Area ("area", e.g. "ap-guangzhou") or Custom Endpoint ("endpoint") is required.',
      { field: 'area' }
    )
  }
  if (area && !REGION_CODE_REGEX.test(area)) {
    throw new ConfigurationError(
      `Invalid Tencent COS Region/Area "${area}". Example: "ap-guangzhou".`,
      { field: 'area' }
    )
  }

  const options = parseOptionalString(input.options) || undefined
  const shared = parseSharedDedupConfig(input)

  return {
    ...shared,
    secretId,
    secretKey,
    bucket,
    appId,
    area: area || 'custom',
    endpoint,
    options
  }
}

function buildSharedDedupSchema(
  ctx: IPicGo,
  userConfig: RawSharedDedupConfig
): IPluginConfig[] {
  return [
    {
      name: 'imageDir',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_IMAGE_DIR_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_IMAGE_DIR_ALIAS')
      },
      default: parseOptionalString(userConfig.imageDir) || DEFAULT_CONFIG.imageDir,
      required: true,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_IMAGE_DIR_MESSAGE')
      }
    },
    {
      name: 'indexPath',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_INDEX_PATH_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_INDEX_PATH_ALIAS')
      },
      default: parseOptionalString(userConfig.indexPath) || DEFAULT_CONFIG.indexPath,
      required: true,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_INDEX_PATH_MESSAGE')
      }
    },
    {
      name: 'cdnPrefix',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_CDN_PREFIX_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_CDN_PREFIX_ALIAS')
      },
      default: parseOptionalString(userConfig.cdnPrefix),
      required: false,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_CDN_PREFIX_MESSAGE')
      }
    },
    {
      name: 'namingStrategy',
      type: 'list',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_NAMING_STRATEGY_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_NAMING_STRATEGY_ALIAS')
      },
      default: parseOptionalString(userConfig.namingStrategy) || DEFAULT_CONFIG.namingStrategy,
      required: true,
      get choices() {
        return [
          { name: translate(ctx, 'GITHUB_DEDUP_NAMING_CHOICE_HASH_EXT'), value: 'hash-ext' },
          { name: translate(ctx, 'GITHUB_DEDUP_NAMING_CHOICE_HASH'), value: 'hash' },
          { name: translate(ctx, 'GITHUB_DEDUP_NAMING_CHOICE_ORIGINAL'), value: 'original' },
          { name: translate(ctx, 'GITHUB_DEDUP_NAMING_CHOICE_TEMPLATE'), value: 'template' }
        ]
      },
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_NAMING_STRATEGY_MESSAGE')
      }
    },
    {
      name: 'namingTemplate',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_NAMING_TEMPLATE_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_NAMING_TEMPLATE_ALIAS')
      },
      default: parseOptionalString(userConfig.namingTemplate) || DEFAULT_CONFIG.namingTemplate,
      required: false,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_NAMING_TEMPLATE_MESSAGE')
      }
    },
    {
      name: 'enableVerification',
      type: 'confirm',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_ENABLE_VERIFICATION_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_ENABLE_VERIFICATION_ALIAS')
      },
      default:
        userConfig.enableVerification !== undefined
          ? Boolean(userConfig.enableVerification)
          : DEFAULT_CONFIG.enableVerification,
      required: true,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_ENABLE_VERIFICATION_MESSAGE')
      }
    },
    {
      name: 'retryCount',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_RETRY_COUNT_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_RETRY_COUNT_ALIAS')
      },
      default:
        userConfig.retryCount !== undefined
          ? String(userConfig.retryCount)
          : String(DEFAULT_CONFIG.retryCount),
      required: false,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_RETRY_COUNT_MESSAGE')
      }
    },
    {
      name: 'cacheTtlSeconds',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_CACHE_TTL_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_CACHE_TTL_ALIAS')
      },
      default:
        userConfig.cacheTtlSeconds !== undefined
          ? String(userConfig.cacheTtlSeconds)
          : String(DEFAULT_CONFIG.cacheTtlSeconds),
      required: false,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_CACHE_TTL_MESSAGE')
      }
    }
  ]
}

/**
 * PicGo CLI & GUI configuration schema for `github-dedup`.
 */
export function getPluginConfigSchema(ctx: IPicGo): IPluginConfig[] {
  registerPluginLocales(ctx)
  const userConfig = ctx.getConfig<RawGitHubDedupConfig>(CONFIG_KEY) ?? {}

  return [
    {
      name: 'token',
      type: 'password',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_TOKEN_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_TOKEN_ALIAS')
      },
      default: parseOptionalString(userConfig.token),
      required: true,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_TOKEN_MESSAGE')
      }
    },
    {
      name: 'owner',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_OWNER_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_OWNER_ALIAS')
      },
      default: parseOptionalString(userConfig.owner),
      required: true,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_OWNER_MESSAGE')
      }
    },
    {
      name: 'repo',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_REPO_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_REPO_ALIAS')
      },
      default: parseOptionalString(userConfig.repo),
      required: true,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_REPO_MESSAGE')
      }
    },
    {
      name: 'branch',
      type: 'input',
      get alias() {
        return translate(ctx, 'GITHUB_DEDUP_BRANCH_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'GITHUB_DEDUP_BRANCH_ALIAS')
      },
      default: parseOptionalString(userConfig.branch) || DEFAULT_CONFIG.branch,
      required: true,
      get message() {
        return translate(ctx, 'GITHUB_DEDUP_BRANCH_MESSAGE')
      }
    },
    ...buildSharedDedupSchema(ctx, userConfig)
  ]
}

/**
 * PicGo CLI & GUI configuration schema for `aliyun-dedup`.
 */
export function getAliyunConfigSchema(ctx: IPicGo): IPluginConfig[] {
  registerPluginLocales(ctx)
  const userConfig = ctx.getConfig<RawAliyunDedupConfig>(ALIYUN_CONFIG_KEY) ?? {}

  return [
    {
      name: 'accessKeyId',
      type: 'input',
      get alias() {
        return translate(ctx, 'ALIYUN_DEDUP_ACCESS_KEY_ID_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'ALIYUN_DEDUP_ACCESS_KEY_ID_ALIAS')
      },
      default: parseOptionalString(userConfig.accessKeyId),
      required: true,
      get message() {
        return translate(ctx, 'ALIYUN_DEDUP_ACCESS_KEY_ID_MESSAGE')
      }
    },
    {
      name: 'accessKeySecret',
      type: 'password',
      get alias() {
        return translate(ctx, 'ALIYUN_DEDUP_ACCESS_KEY_SECRET_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'ALIYUN_DEDUP_ACCESS_KEY_SECRET_ALIAS')
      },
      default: parseOptionalString(userConfig.accessKeySecret),
      required: true,
      get message() {
        return translate(ctx, 'ALIYUN_DEDUP_ACCESS_KEY_SECRET_MESSAGE')
      }
    },
    {
      name: 'bucket',
      type: 'input',
      get alias() {
        return translate(ctx, 'ALIYUN_DEDUP_BUCKET_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'ALIYUN_DEDUP_BUCKET_ALIAS')
      },
      default: parseOptionalString(userConfig.bucket),
      required: true,
      get message() {
        return translate(ctx, 'ALIYUN_DEDUP_BUCKET_MESSAGE')
      }
    },
    {
      name: 'area',
      type: 'input',
      get alias() {
        return translate(ctx, 'ALIYUN_DEDUP_AREA_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'ALIYUN_DEDUP_AREA_ALIAS')
      },
      default: parseOptionalString(userConfig.area),
      required: true,
      get message() {
        return translate(ctx, 'ALIYUN_DEDUP_AREA_MESSAGE')
      }
    },
    {
      name: 'endpoint',
      type: 'input',
      get alias() {
        return translate(ctx, 'ALIYUN_DEDUP_ENDPOINT_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'ALIYUN_DEDUP_ENDPOINT_ALIAS')
      },
      default: parseOptionalString(userConfig.endpoint),
      required: false,
      get message() {
        return translate(ctx, 'ALIYUN_DEDUP_ENDPOINT_MESSAGE')
      }
    },
    ...buildSharedDedupSchema(ctx, userConfig),
    {
      name: 'options',
      type: 'input',
      get alias() {
        return translate(ctx, 'ALIYUN_DEDUP_OPTIONS_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'ALIYUN_DEDUP_OPTIONS_ALIAS')
      },
      default: parseOptionalString(userConfig.options),
      required: false,
      get message() {
        return translate(ctx, 'ALIYUN_DEDUP_OPTIONS_MESSAGE')
      }
    }
  ]
}

/**
 * PicGo CLI & GUI configuration schema for `tcyun-dedup`.
 */
export function getTcyunConfigSchema(ctx: IPicGo): IPluginConfig[] {
  registerPluginLocales(ctx)
  const userConfig = ctx.getConfig<RawTcyunDedupConfig>(TCYUN_CONFIG_KEY) ?? {}

  return [
    {
      name: 'secretId',
      type: 'input',
      get alias() {
        return translate(ctx, 'TCYUN_DEDUP_SECRET_ID_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'TCYUN_DEDUP_SECRET_ID_ALIAS')
      },
      default: parseOptionalString(userConfig.secretId),
      required: true,
      get message() {
        return translate(ctx, 'TCYUN_DEDUP_SECRET_ID_MESSAGE')
      }
    },
    {
      name: 'secretKey',
      type: 'password',
      get alias() {
        return translate(ctx, 'TCYUN_DEDUP_SECRET_KEY_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'TCYUN_DEDUP_SECRET_KEY_ALIAS')
      },
      default: parseOptionalString(userConfig.secretKey),
      required: true,
      get message() {
        return translate(ctx, 'TCYUN_DEDUP_SECRET_KEY_MESSAGE')
      }
    },
    {
      name: 'bucket',
      type: 'input',
      get alias() {
        return translate(ctx, 'TCYUN_DEDUP_BUCKET_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'TCYUN_DEDUP_BUCKET_ALIAS')
      },
      default: parseOptionalString(userConfig.bucket),
      required: true,
      get message() {
        return translate(ctx, 'TCYUN_DEDUP_BUCKET_MESSAGE')
      }
    },
    {
      name: 'appId',
      type: 'input',
      get alias() {
        return translate(ctx, 'TCYUN_DEDUP_APP_ID_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'TCYUN_DEDUP_APP_ID_ALIAS')
      },
      default: parseOptionalString(userConfig.appId),
      required: false,
      get message() {
        return translate(ctx, 'TCYUN_DEDUP_APP_ID_MESSAGE')
      }
    },
    {
      name: 'area',
      type: 'input',
      get alias() {
        return translate(ctx, 'TCYUN_DEDUP_AREA_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'TCYUN_DEDUP_AREA_ALIAS')
      },
      default: parseOptionalString(userConfig.area),
      required: true,
      get message() {
        return translate(ctx, 'TCYUN_DEDUP_AREA_MESSAGE')
      }
    },
    {
      name: 'endpoint',
      type: 'input',
      get alias() {
        return translate(ctx, 'TCYUN_DEDUP_ENDPOINT_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'TCYUN_DEDUP_ENDPOINT_ALIAS')
      },
      default: parseOptionalString(userConfig.endpoint),
      required: false,
      get message() {
        return translate(ctx, 'TCYUN_DEDUP_ENDPOINT_MESSAGE')
      }
    },
    ...buildSharedDedupSchema(ctx, userConfig),
    {
      name: 'options',
      type: 'input',
      get alias() {
        return translate(ctx, 'TCYUN_DEDUP_OPTIONS_ALIAS')
      },
      get prefix() {
        return translate(ctx, 'TCYUN_DEDUP_OPTIONS_ALIAS')
      },
      default: parseOptionalString(userConfig.options),
      required: false,
      get message() {
        return translate(ctx, 'TCYUN_DEDUP_OPTIONS_MESSAGE')
      }
    }
  ]
}
