import { t } from '@lingui/core/macro'
import { THEMES } from '@/features/settings/constants'
import { DEFAULT_SETTINGS, useSettings } from '@/features/settings/store'
import type { ThemePackage } from '@/lib/ipc'
import {
  TOKEN_NAMES,
  guessScheme,
  isHex,
  isT3Palette,
  joinRelative,
  loadTheme,
  mapTheme,
  normalizeHex,
  parseJsonc,
  schemeOf,
  t3PaletteTheme,
  themeBlock
} from '@/lib/theme-map'
import type { Scheme, ThemeSource, TokenColor } from '@/lib/theme-map'
import { sliceWhole } from '@/lib/utils'
import { MAX_THEME_LABEL, USER_THEMES_STYLE_ID } from './constants'
import type { PackageThemes, ThemeDraft, UserTheme } from './types'

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

const USER_THEME_ID = /^user-[a-z0-9-]{1,40}$/
const PLUGIN_THEME_ID = /^plugin-[a-z0-9-]{1,140}$/

const cleanLabel = (value: unknown, fallback: string) => {
  const label = typeof value === 'string' ? sliceWhole(value.trim(), MAX_THEME_LABEL) : ''
  return label || fallback
}

const cleanTokens = (raw: unknown): Record<string, string> => {
  if (!isRecord(raw)) return {}
  return Object.fromEntries(
    TOKEN_NAMES.flatMap((name) => {
      const value = raw[name]
      return isHex(value) ? [[name, normalizeHex(value)]] : []
    })
  )
}

const parseTheme = (raw: unknown, idPattern: RegExp): UserTheme | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !idPattern.test(raw.id)) return null
  const scheme = raw.scheme === 'light' || raw.scheme === 'dark' ? raw.scheme : null
  const tokens = cleanTokens(raw.tokens)
  if (!scheme || !tokens['--background']) return null
  return {
    id: raw.id,
    label: cleanLabel(raw.label, 'Untitled theme'),
    scheme,
    tokens,
    origin: typeof raw.origin === 'string' ? raw.origin : null,
    collection: typeof raw.collection === 'string' ? raw.collection : null
  }
}

const parseThemes = (raw: unknown, idPattern: RegExp): Array<UserTheme> => {
  if (!Array.isArray(raw)) return []
  const themes = raw.map((theme) => parseTheme(theme, idPattern)).filter((theme): theme is UserTheme => theme !== null)
  return themes.filter((theme, index) => themes.findIndex((other) => other.id === theme.id) === index)
}

export const parseUserThemes = (raw: unknown) => parseThemes(raw, USER_THEME_ID)

export const parsePluginThemes = (raw: unknown) => parseThemes(raw, PLUGIN_THEME_ID)

export const customThemes = (settings: { userThemes: Array<UserTheme>; pluginThemes: Array<UserTheme> }) => [
  ...settings.userThemes,
  ...settings.pluginThemes
]

export const isKnownTheme = (id: unknown, userThemes: ReadonlyArray<UserTheme>): id is string =>
  typeof id === 'string' && (THEMES.some((theme) => theme.id === id) || userThemes.some((theme) => theme.id === id))

export const themeScheme = (id: string, userThemes: ReadonlyArray<UserTheme>): Scheme =>
  THEMES.find((theme) => theme.id === id)?.scheme ?? userThemes.find((theme) => theme.id === id)?.scheme ?? 'dark'

export const themeLabel = (id: string, userThemes: ReadonlyArray<UserTheme>) =>
  THEMES.find((theme) => theme.id === id)?.label ?? userThemes.find((theme) => theme.id === id)?.label ?? id

// Ids are checked by parseUserThemes, so they are safe inside the selector.
export const themeCss = (id: string, scheme: Scheme, tokens: Readonly<Record<string, string>>) =>
  themeBlock(`[data-theme="${id}"]`, scheme, new Map(Object.entries(tokens)))

export const writeStyle = (id: string, css: string) => {
  const style = document.getElementById(id) ?? document.createElement('style')
  style.id = id
  style.textContent = css
  // Rust puts the saved theme's style before <head>, where `:root` in the app's own CSS would win over it.
  document.head.append(style)
}

const userThemeCss = (themes: ReadonlyArray<UserTheme>) =>
  themes.map((theme) => themeCss(theme.id, theme.scheme, theme.tokens)).join('\n\n')

export const writeUserThemes = (themes: ReadonlyArray<UserTheme>) =>
  writeStyle(USER_THEMES_STYLE_ID, userThemeCss(themes))

// The values the web view resolves for a theme, so a user theme missing a newer token still gets one.
export const tokensOf = (id: string): Record<string, string> => {
  const probe = document.createElement('div')
  probe.dataset.theme = id
  probe.hidden = true
  document.body.append(probe)
  const style = getComputedStyle(probe)
  const tokens = cleanTokens(Object.fromEntries(TOKEN_NAMES.map((name) => [name, style.getPropertyValue(name).trim()])))
  probe.remove()
  return tokens
}

const tokensFrom = (source: ThemeSource, scheme: Scheme) => Object.fromEntries(mapTheme({ scheme, ...source }).values)

const plistValue = (element: Element): unknown => {
  const children = [...element.children]
  switch (element.tagName) {
    case 'dict': {
      const entries: Json = {}
      for (let index = 0; index + 1 < children.length; index += 2) {
        const key = children[index]
        const value = children[index + 1]
        if (key?.tagName === 'key' && value) entries[key.textContent ?? ''] = plistValue(value)
      }
      return entries
    }
    case 'array':
      return children.map(plistValue)
    case 'string':
      return element.textContent ?? ''
    default:
      return undefined
  }
}

// A `.tmTheme` is a plist whose `settings` array holds the same rules as `tokenColors`.
const parseTmTheme = (xml: string): Array<TokenColor> => {
  const document = new DOMParser().parseFromString(xml, 'application/xml')
  const root = document.querySelector('parsererror') ? null : document.documentElement.firstElementChild
  const theme = root ? plistValue(root) : null
  if (!isRecord(theme) || !Array.isArray(theme.settings)) {
    throw new Error(t`A token colour file is not a TextMate theme`)
  }
  return theme.settings.flatMap((rule): Array<TokenColor> => {
    if (!isRecord(rule) || !isRecord(rule.settings)) return []
    const { foreground, background } = rule.settings
    return [
      {
        ...(typeof rule.scope === 'string' ? { scope: rule.scope } : {}),
        settings: {
          ...(isHex(foreground) ? { foreground } : {}),
          ...(isHex(background) ? { background } : {})
        }
      }
    ]
  })
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const themesFromPackage = (pkg: ThemePackage): PackageThemes => {
  const read = (path: string) => {
    const text = pkg.files[path]
    if (text === undefined) throw new Error(t`${path} is missing from the extension`)
    return text
  }
  const reader = { read, readTokenColors: (path: string) => parseTmTheme(read(path)) }
  const drafts: Array<ThemeDraft> = []
  const failures: Array<string> = []
  for (const contribution of pkg.themes) {
    const path = joinRelative('extension/package.json', contribution.path)
    try {
      if (!path) throw new Error(t`it points outside the extension`)
      const source = loadTheme(path, reader)
      const file = parseJsonc(read(path))
      const scheme =
        schemeOf(contribution.uiTheme) ?? schemeOf(isRecord(file) ? file.type : null) ?? guessScheme(source)
      drafts.push({
        label: cleanLabel(contribution.label, pkg.displayName),
        scheme,
        tokens: tokensFrom(source, scheme),
        origin: `Open VSX: ${pkg.id} ${pkg.version}`,
        collection: pkg.id
      })
    } catch (error) {
      const name = contribution.label ?? contribution.path
      const reason = errorText(error)
      failures.push(t`${name} (${reason})`)
    }
  }
  return { drafts, failures }
}

const SINGLE_FILE = 'theme.json'

const includeHint = () =>
  t`This theme keeps part of itself in another file. Install its extension from Open VSX, or paste a theme that is one file.`

const fromVsCode = (text: string, name: unknown, type: unknown): ThemeDraft => {
  let source: ThemeSource
  try {
    source = loadTheme(SINGLE_FILE, {
      read: (path) => {
        if (path !== SINGLE_FILE) throw new Error(includeHint())
        return text
      }
    })
  } catch (error) {
    throw new Error(errorText(error).includes('another format') ? includeHint() : errorText(error), { cause: error })
  }
  const scheme = schemeOf(type) ?? guessScheme(source)
  return {
    label: cleanLabel(name, 'Imported theme'),
    scheme,
    tokens: tokensFrom(source, scheme),
    origin: t`Imported`,
    collection: null
  }
}

const fromT3 = async (file: Json): Promise<Array<ThemeDraft>> => {
  const { SYNTAX_FILES } = await import('./syntax-sources')
  const reader = {
    read: (path: string) => {
      const text = SYNTAX_FILES[path]
      if (text === undefined) throw new Error(t`Missing ${path}`)
      return text
    }
  }
  const appearance = schemeOf(file.appearance) ?? 'light'
  const variants = isRecord(file.variants) ? file.variants : {}
  const palettes = (['dark', 'light'] as const).flatMap((scheme) => {
    const palette = scheme === appearance ? file.colors : variants[scheme]
    return isT3Palette(palette) ? [{ scheme, palette }] : []
  })
  const name = cleanLabel(file.name ?? file.label, 'T3 Code theme')
  return palettes.map(({ scheme, palette }) => {
    const source = t3PaletteTheme(palette, loadTheme(`vscode/${scheme}_modern.json`, reader))
    return {
      label: palettes.length > 1 ? `${name} ${scheme === 'dark' ? 'Dark' : 'Light'}` : name,
      scheme,
      tokens: tokensFrom(source, scheme),
      origin: t`Imported from T3 Code`,
      collection: null
    }
  })
}

// A VS Code colour theme, a T3 Code theme, or a Mood Code theme copied with "Copy theme JSON".
export const themesFromText = async (text: string): Promise<Array<ThemeDraft>> => {
  let value: unknown
  try {
    value = parseJsonc(text)
  } catch {
    throw new Error(t`That is not valid JSON.`)
  }
  if (!isRecord(value)) throw new Error(t`That JSON is not a theme.`)
  if (isRecord(value.tokens)) {
    const tokens = cleanTokens(value.tokens)
    const scheme = schemeOf(value.scheme)
    if (!scheme || !tokens['--background']) throw new Error(t`That Mood Code theme has no scheme or background.`)
    const label = cleanLabel(value.label, 'Imported theme')
    return [{ label, scheme, tokens, origin: t`Imported`, collection: null }]
  }
  if (isT3Palette(value.colors)) return fromT3(value)
  if (isRecord(value.colors) || Array.isArray(value.tokenColors) || typeof value.include === 'string') {
    return [fromVsCode(text, value.name ?? value.displayName, value.type)]
  }
  throw new Error(t`That JSON is not a VS Code, T3 Code or Mood Code theme.`)
}

export const exportTheme = (theme: UserTheme) =>
  JSON.stringify({ label: theme.label, scheme: theme.scheme, tokens: theme.tokens }, null, 2)

const newThemeId = (taken: ReadonlyArray<UserTheme>): string => {
  const id = `user-${crypto.randomUUID().slice(0, 8)}`
  return taken.some((theme) => theme.id === id) ? newThemeId(taken) : id
}

export const saveTheme = (draft: ThemeDraft, id: string | null): string => {
  const { userThemes, update } = useSettings.getState()
  if (id && userThemes.some((theme) => theme.id === id)) {
    update({ userThemes: userThemes.map((theme) => (theme.id === id ? { ...draft, id } : theme)), theme: id })
    return id
  }
  const created = newThemeId(userThemes)
  update({ userThemes: [...userThemes, { ...draft, id: created }], theme: created })
  return created
}

// Reinstalling an extension replaces its themes in place, so a selected one stays selected.
export const addThemes = (drafts: ReadonlyArray<ThemeDraft>): Array<string> => {
  const { userThemes, update } = useSettings.getState()
  let next = [...userThemes]
  const ids = drafts.map((draft) => {
    const existing = draft.collection
      ? next.find((theme) => theme.collection === draft.collection && theme.label === draft.label)
      : undefined
    const id = existing?.id ?? newThemeId(next)
    next = existing ? next.map((theme) => (theme.id === id ? { ...draft, id } : theme)) : [...next, { ...draft, id }]
    return id
  })
  update({ userThemes: next, ...(ids[0] ? { theme: ids[0] } : {}) })
  return ids
}

export const duplicateTheme = (id: string) => {
  const { userThemes, update } = useSettings.getState()
  const source = userThemes.find((theme) => theme.id === id)
  if (!source) return
  const copy = { ...source, id: newThemeId(userThemes), label: sliceWhole(`${source.label} copy`, MAX_THEME_LABEL) }
  const basis = source.label
  update({ userThemes: [...userThemes, { ...copy, origin: t`Based on ${basis}`, collection: null }] })
}

export const deleteTheme = (id: string) => {
  const { userThemes, theme, update } = useSettings.getState()
  update({
    userThemes: userThemes.filter((item) => item.id !== id),
    ...(theme === id ? { theme: DEFAULT_SETTINGS.theme } : {})
  })
}
