import { i18n } from '@/locales/i18n'

// Hermes builds without Intl.DisplayNames exist, so the tag itself is the fallback name.
export function languageName(tag: string) {
  if (typeof Intl.DisplayNames !== 'function') return tag
  try {
    return new Intl.DisplayNames([i18n.locale], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}
