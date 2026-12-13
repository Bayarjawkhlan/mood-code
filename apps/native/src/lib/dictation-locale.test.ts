import { describe, expect, test } from 'vitest'

import { dictationLocale } from './dictation-locale'

const SUPPORTED = ['en-GB', 'en-US', 'en-AU', 'de-DE', 'de-CH', 'pt-BR']

describe('dictationLocale', () => {
  test('keeps a supported phone locale', () => {
    expect(dictationLocale('en-GB', SUPPORTED)).toBe('en-GB')
    expect(dictationLocale('de_CH', SUPPORTED)).toBe('de-CH')
  })

  test('falls back to US English for an unsupported English region', () => {
    expect(dictationLocale('en-MN', SUPPORTED)).toBe('en-US')
  })

  test('falls back to the first locale of the same language otherwise', () => {
    expect(dictationLocale('de-AT', SUPPORTED)).toBe('de-DE')
  })

  test('returns null when the language has no recognizer', () => {
    expect(dictationLocale('mn-MN', SUPPORTED)).toBeNull()
  })
})
