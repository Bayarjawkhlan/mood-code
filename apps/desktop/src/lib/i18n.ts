import { i18n, setupI18n } from '@lingui/core'
import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react'
import { useCallback } from 'react'
import { messages as de } from '@/locales/de/messages.po'
import { messages as en } from '@/locales/en/messages.po'

const LOCALES = ['en', 'de'] as const

export type Locale = (typeof LOCALES)[number]

// A fixed string (a name, a path, a user's own text) or a message translated where it renders.
export type Label = MessageDescriptor | string

// The first OS language Mood Code has a catalog for; English when none.
const systemLocale = (): Locale => {
  for (const tag of navigator.languages) {
    const base = new Intl.Locale(tag).language
    const locale = LOCALES.find((candidate) => candidate === base)
    if (locale) return locale
  }
  return 'en'
}

const resolveLocale = (language: Locale | 'system'): Locale => (language === 'system' ? systemLocale() : language)

// Dates follow the OS region when it speaks the app's language, so English on a British Mac stays en-GB.
export const formattingLocale = () => {
  const region = navigator.languages.find((tag) => new Intl.Locale(tag).language === i18n.locale)
  return region ?? i18n.locale
}

export const activateLanguage = (language: Locale | 'system') => {
  const locale = resolveLocale(language)
  document.documentElement.lang = locale
  if (i18n.locale !== locale) i18n.activate(locale)
}

i18n.load({ en, de })
activateLanguage('system')

export const translate = (text: Label) => (typeof text === 'string' ? text : i18n._(text))

// Re-renders the caller when the language changes.
export const useTranslate = () => {
  const { i18n: active } = useLingui()
  return useCallback((text: Label) => (typeof text === 'string' ? text : active._(text)), [active])
}

export { i18n }

const english = setupI18n({ locale: 'en', messages: { en } })

// For text an agent reads, which stays English in every language.
export const inEnglish = (text: MessageDescriptor) => english._(text)

// Both the English source and the active translation, so a search matches in either language.
export const searchText = (text: Label) =>
  typeof text === 'string' ? text.toLowerCase() : `${english._(text)} ${i18n._(text)}`.toLowerCase()
