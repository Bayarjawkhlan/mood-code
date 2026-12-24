import { customThemes, isKnownTheme } from '@/features/themes/utils'
import { isRecord, oneOf } from '@/lib/parse'
import type { Json } from '@/lib/parse'
import { AGENT_OPTIONS, COMMIT_AGENT_OPTIONS, FONT_SIZES, TITLE_AGENT_OPTIONS } from './constants'
import { DEFAULT_SETTINGS } from './store'
import type { Settings } from './types'
import { parseAccess, parseSettingsAdditions } from './utils'

const nearest = (value: unknown, options: ReadonlyArray<number>, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? options.reduce((best, option) => (Math.abs(option - value) < Math.abs(best - value) ? option : best), fallback)
    : fallback

export const parseSettings = (raw: unknown): Settings => {
  const stored = isRecord(raw) ? raw : {}
  const settings: Json = { ...DEFAULT_SETTINGS }
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (typeof stored[key] === typeof fallback) settings[key] = stored[key]
  }
  const additions = parseSettingsAdditions(stored)
  return {
    ...(settings as Settings),
    ...additions,
    defaultAgent: oneOf(
      stored.defaultAgent,
      AGENT_OPTIONS.map((option) => option.id),
      DEFAULT_SETTINGS.defaultAgent
    ),
    commitAgent: oneOf(
      stored.commitAgent,
      COMMIT_AGENT_OPTIONS.map((option) => option.id),
      DEFAULT_SETTINGS.commitAgent
    ),
    titleAgent: oneOf(
      stored.titleAgent,
      TITLE_AGENT_OPTIONS.map((option) => option.id),
      DEFAULT_SETTINGS.titleAgent
    ),
    access: parseAccess(stored.access) ?? DEFAULT_SETTINGS.access,
    theme: isKnownTheme(stored.theme, customThemes(additions)) ? stored.theme : DEFAULT_SETTINGS.theme,
    editorFontSize: nearest(stored.editorFontSize, FONT_SIZES, DEFAULT_SETTINGS.editorFontSize),
    terminalFontSize: nearest(stored.terminalFontSize, FONT_SIZES, DEFAULT_SETTINGS.terminalFontSize)
  }
}
