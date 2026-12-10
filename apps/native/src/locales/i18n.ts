// Hermes has no Intl.PluralRules (or the Intl.Locale it relies on), which Lingui's plurals need; keep these first.
import '@formatjs/intl-locale/polyfill.js'
import '@formatjs/intl-pluralrules/polyfill.js'
import '@formatjs/intl-pluralrules/locale-data/en.js'
import '@formatjs/intl-pluralrules/locale-data/de.js'
import { i18n } from '@lingui/core'
import type { MessageDescriptor } from '@lingui/core'
import { getLocales } from 'expo-localization'

import { messages as de } from '@/locales/de/messages.po'
import { messages as en } from '@/locales/en/messages.po'

const LOCALES = ['en', 'de'] as const

export type Locale = (typeof LOCALES)[number]

export type Language = Locale | 'system'

// Pass the `t` from useLingui(): its identity changes with the locale, so memoized text re-renders after a switch.
export type Translate = (descriptor: MessageDescriptor) => string

const systemLocale = (): Locale => {
  for (const { languageCode } of getLocales()) {
    const locale = LOCALES.find((candidate) => candidate === languageCode)
    if (locale) return locale
  }
  return 'en'
}

export const activateLanguage = (language: Language) => {
  const locale = language === 'system' ? systemLocale() : language
  if (i18n.locale !== locale) i18n.activate(locale)
}

i18n.load({ en, de })
activateLanguage('system')

export { i18n }
