import { type Locale, i18n } from '@/locales/i18n'

// Language names stay in their own language, so someone stuck in the wrong one can still find theirs.
export const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', de: 'Deutsch' }

// Hermes builds without Intl.DisplayNames exist, so the tag itself is the fallback name.
export function languageName(tag: string) {
  if (typeof Intl.DisplayNames !== 'function') return tag
  try {
    return new Intl.DisplayNames([i18n.locale], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}
