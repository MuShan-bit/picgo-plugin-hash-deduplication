import path from 'node:path'

export type NamingStrategy = 'hash-ext' | 'hash' | 'original' | 'template'

export interface NamingInput {
  strategy: NamingStrategy
  template?: string
  sha256: string
  extension: string
  originalFileName?: string
  now?: Date
}

/**
 * Normalizes a GitHub repository relative path using forward slashes and removes unsafe segments.
 */
export function normalizeRepoPath(rawPath: string): string {
  const replaced = rawPath.replace(/\\/g, '/').trim()
  const segments = replaced
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment !== '.' && segment !== '..')
  return segments.join('/')
}

/**
 * Sanitizes a single filename component so it is safe on GitHub and across macOS/Windows/Linux.
 */
export function sanitizeFileNamePart(name: string): string {
  return name
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .replace(/\.+$/, '')
    .replace(/_+/g, '_')
    .slice(0, 128)
}

function getOriginalBaseName(originalFileName?: string): string {
  if (!originalFileName) {
    return ''
  }
  const normalized = originalFileName.replace(/\\/g, '/')
  const base = path.posix.basename(normalized)
  const ext = path.posix.extname(base)
  const withoutExt = ext ? base.slice(0, -ext.length) : base
  return sanitizeFileNamePart(withoutExt)
}

function renderTemplate(
  template: string,
  tokens: {
    sha256: string
    ext: string
    origin: string
    now: Date
  }
): string {
  const pad2 = (n: number): string => String(n).padStart(2, '0')
  const year = String(tokens.now.getUTCFullYear())
  const month = pad2(tokens.now.getUTCMonth() + 1)
  const day = pad2(tokens.now.getUTCDate())
  const hour = pad2(tokens.now.getUTCHours())
  const minute = pad2(tokens.now.getUTCMinutes())
  const second = pad2(tokens.now.getUTCSeconds())
  const extname = tokens.ext ? `.${tokens.ext}` : ''

  return template.replace(/\{([a-zA-Z0-9_]+)(?::(\d+))?\}/g, (match, key: string, lenArg?: string) => {
    switch (key) {
      case 'sha256':
      case 'hash': {
        if (lenArg) {
          const parsed = Number.parseInt(lenArg, 10)
          const clamped = Math.max(4, Math.min(64, Number.isFinite(parsed) ? parsed : 64))
          return tokens.sha256.slice(0, clamped)
        }
        return tokens.sha256
      }
      case 'shortHash':
        return tokens.sha256.slice(0, 12)
      case 'ext':
        return tokens.ext
      case 'extname':
        return extname
      case 'origin':
      case 'name':
        return tokens.origin || tokens.sha256.slice(0, 12)
      case 'year':
      case 'YYYY':
        return year
      case 'month':
      case 'MM':
        return month
      case 'day':
      case 'DD':
        return day
      case 'hour':
      case 'HH':
        return hour
      case 'minute':
      case 'mm':
        return minute
      case 'second':
      case 'ss':
        return second
      case 'timestamp':
        return String(tokens.now.getTime())
      default:
        return match
    }
  })
}

/**
 * Generates a relative file path (filename or nested relative path when template contains `/`)
 * according to the configured naming strategy.
 */
export function generateRelativeFileName(input: NamingInput): string {
  const ext = input.extension.replace(/^\.+/, '').toLowerCase()
  const origin = getOriginalBaseName(input.originalFileName)
  const now = input.now ?? new Date()

  let rawResult: string

  switch (input.strategy) {
    case 'hash':
      rawResult = input.sha256
      break
    case 'original': {
      const base = origin || input.sha256.slice(0, 12)
      rawResult = ext ? `${base}.${ext}` : base
      break
    }
    case 'template': {
      const tpl = (input.template ?? '').trim() || '{sha256}.{ext}'
      rawResult = renderTemplate(tpl, {
        sha256: input.sha256,
        ext,
        origin,
        now
      })
      break
    }
    case 'hash-ext':
    default:
      rawResult = ext ? `${input.sha256}.${ext}` : input.sha256
      break
  }

  const normalizedSegments = normalizeRepoPath(rawResult)
    .split('/')
    .map((segment) => sanitizeFileNamePart(segment))
    .filter((segment) => segment.length > 0)

  if (normalizedSegments.length === 0) {
    return ext ? `${input.sha256}.${ext}` : input.sha256
  }

  return normalizedSegments.join('/')
}

/**
 * Joins the configured image directory and generated relative filename into a clean repo path.
 */
export function buildTargetRepoPath(imageDirectory: string, relativeFileName: string): string {
  const dir = normalizeRepoPath(imageDirectory)
  const file = normalizeRepoPath(relativeFileName)
  return dir ? `${dir}/${file}` : file
}

/**
 * Produces a deterministic collision-free variant of a repo path by inserting a short SHA-256 suffix
 * before the file extension.
 */
export function disambiguateRepoPath(repoPath: string, sha256: string, attempt = 1): string {
  const normalized = normalizeRepoPath(repoPath)
  const dir = path.posix.dirname(normalized)
  const base = path.posix.basename(normalized)
  const ext = path.posix.extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base
  const suffix = attempt <= 1 ? sha256.slice(0, 8) : `${sha256.slice(0, 12)}-${attempt}`
  const newBase = `${stem}-${suffix}${ext}`
  return dir && dir !== '.' ? `${dir}/${newBase}` : newBase
}

export function encodeRepoPathForUrl(repoPath: string): string {
  return normalizeRepoPath(repoPath)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/**
 * Builds the public image URL for a repository file path, supporting optional CDN prefixes.
 */
export function buildImageUrl(
  options: {
    owner: string
    repo: string
    branch: string
    cdnPrefix?: string
  },
  repoPath: string
): string {
  const encodedPath = encodeRepoPathForUrl(repoPath)
  const cdn = options.cdnPrefix?.trim()

  if (cdn) {
    if (cdn.includes('{path}')) {
      return cdn
        .replace(/\{owner\}/g, encodeURIComponent(options.owner))
        .replace(/\{repo\}/g, encodeURIComponent(options.repo))
        .replace(/\{branch\}/g, encodeURIComponent(options.branch))
        .replace(/\{path\}/g, encodedPath)
    }
    const cleanPrefix = cdn.replace(/\/+$/, '')
    return `${cleanPrefix}/${encodedPath}`
  }

  return `https://raw.githubusercontent.com/${encodeURIComponent(options.owner)}/${encodeURIComponent(
    options.repo
  )}/${encodeURIComponent(options.branch)}/${encodedPath}`
}
