import type { IPicGo } from 'picgo'
import { LocaleDictionary, LocaleKey, en } from './en'
import { zhCN } from './zh-CN'
import { zhTW } from './zh-TW'

export type { LocaleDictionary, LocaleKey }
export { en, zhCN, zhTW }

export type Translator = (key: LocaleKey, args?: Record<string, string | number>) => string

const LOCALES: Record<string, LocaleDictionary> = {
  en,
  'zh-CN': zhCN,
  'zh-TW': zhTW
}

const registeredContexts = new WeakSet<IPicGo>()

function interpolate(template: string, args?: Record<string, string | number>): string {
  if (!args) {
    return template
  }
  return Object.entries(args).reduce(
    (result, [key, value]) => result.replace(new RegExp(`\\$\\{${key}\\}`, 'g'), String(value)),
    template
  )
}

function resolveFallbackLocale(lang?: string): LocaleDictionary {
  if (!lang) {
    return en
  }
  const normalized = lang.trim()
  if (LOCALES[normalized]) {
    return LOCALES[normalized]
  }
  const lower = normalized.toLowerCase()
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) {
    return zhTW
  }
  if (lower.startsWith('zh')) {
    return zhCN
  }
  return en
}

/**
 * Registers plugin locale dictionaries into PicGo's built-in i18n manager (`ctx.i18n`)
 * so UI labels, prompts, logs, and notifications stay synchronized with PicGo's active language.
 */
export function registerPluginLocales(ctx: IPicGo): void {
  if (!ctx || registeredContexts.has(ctx)) {
    return
  }
  registeredContexts.add(ctx)

  if (!ctx.i18n || typeof ctx.i18n.addLocale !== 'function') {
    return
  }

  for (const [lang, dict] of Object.entries(LOCALES)) {
    try {
      ctx.i18n.addLocale(lang, dict)
    } catch {
      // Ignore if a custom PicGo host does not register one of the built-in languages
    }
  }
}

/**
 * Translates a plugin locale key using PicGo's active language, falling back gracefully
 * if PicGo is set to an unsupported custom locale or running without `ctx.i18n`.
 */
export function translate(
  ctx: IPicGo | undefined,
  key: LocaleKey,
  args?: Record<string, string | number>
): string {
  if (ctx) {
    registerPluginLocales(ctx)
    if (ctx.i18n && typeof ctx.i18n.translate === 'function') {
      const stringArgs: Record<string, string> | undefined = args
        ? Object.fromEntries(Object.entries(args).map(([k, v]) => [k, String(v)]))
        : undefined
      const translated = ctx.i18n.translate(key, stringArgs)
      if (translated && translated !== key) {
        return translated
      }
    }

    const configuredLang = ctx.getConfig<string>('settings.language')
    const fallbackDict = resolveFallbackLocale(configuredLang)
    return interpolate(fallbackDict[key] ?? en[key], args)
  }

  return interpolate(en[key], args)
}

export function createTranslator(ctx?: IPicGo): Translator {
  return (key, args) => translate(ctx, key, args)
}
