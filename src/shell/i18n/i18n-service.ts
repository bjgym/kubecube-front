import { Context, Service } from '@deepseek-ai/cordis'
import i18next, { type i18n as I18nInstance } from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en.json'
import messages from './locales/messages.en.json'
import zhHans from './locales/zh-Hans.json'

export type Locale = 'zh-Hans' | 'en'

export const SUPPORTED_LOCALES: readonly Locale[] = ['zh-Hans', 'en']
export const LOCALE_STORAGE_KEY = 'kubecube-cordis.locale'

const resources = {
  'zh-Hans': { translation: zhHans },
  en: { translation: en, messages },
} as const

function detectLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY)
    if (saved === 'en' || saved === 'zh-Hans') return saved
  } catch {
    // Fall through to the browser language.
  }
  return navigator.language.toLowerCase().startsWith('en') ? 'en' : 'zh-Hans'
}

export class I18nService extends Service {
  static readonly provide = 'i18n'

  readonly instance: I18nInstance
  private localeValue: Locale
  private readonly listeners = new Set<() => void>()

  constructor(ctx: Context) {
    super(ctx, 'i18n')
    this.localeValue = detectLocale()
    this.instance = i18next.createInstance()
    void this.instance.use(initReactI18next).init({
      resources,
      lng: this.localeValue,
      fallbackLng: 'zh-Hans',
      interpolation: { escapeValue: false },
    })
    document.documentElement.lang = this.localeValue
  }

  get locale(): Locale {
    return this.localeValue
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setLocale(next: Locale): void {
    if (next === this.localeValue) return
    this.localeValue = next
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, next)
    } catch {
      // The in-memory language still applies for this session.
    }
    document.documentElement.lang = next
    void this.instance.changeLanguage(next)
    for (const listener of this.listeners) listener()
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    i18n: I18nService
  }
}
