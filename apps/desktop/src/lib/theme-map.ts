// Shared by scripts/themes/generate.ts (run by Node with type stripping) and the app: relative imports only, no enums.

export type Scheme = 'dark' | 'light'

export type TokenColor = { scope?: string | Array<string>; settings?: { foreground?: string; background?: string } }

export type ThemeSource = { colors: Record<string, string>; tokenColors: Array<TokenColor> }

export type Theme = ThemeSource & { scheme: Scheme }

export type Resolve = (theme: Theme) => string

type Lift = { min: number; on: ReadonlyArray<string> }

type Token = { name: string; resolve: Resolve; lift?: Lift } | 'gap'

export type Mapping = {
  map?: Readonly<Record<string, Resolve>>
  lifts?: Readonly<Record<string, string>>
}

type Lifted = { name: string; from: string; fromRatio: number; to: string; toRatio: number; min: number }

type Rgb = [number, number, number]

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i

export const isHex = (value: unknown): value is string => typeof value === 'string' && HEX.test(value)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseHex = (hex: string): { rgb: Rgb; alpha: number } => {
  const digits = hex.replace('#', '')
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits
  const channel = (index: number) => parseInt(full.slice(index * 2, index * 2 + 2), 16)
  return { rgb: [channel(0), channel(1), channel(2)], alpha: full.length === 8 ? channel(3) / 255 : 1 }
}

const toHex = (rgb: Rgb) =>
  `#${rgb
    .map((value) =>
      Math.round(Math.min(255, Math.max(0, value)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`

export const normalizeHex = (hex: string) => {
  const digits = hex.replace('#', '').toLowerCase()
  return `#${digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits}`
}

const mix = (color: string, target: string, amount: number) => {
  const [from, to] = [parseHex(color).rgb, parseHex(target).rgb]
  return toHex(from.map((value, index) => value + ((to[index] ?? 0) - value) * amount) as Rgb)
}

const flatten = (color: string, background: string) => {
  const { rgb, alpha } = parseHex(color)
  if (alpha === 1) return color.toLowerCase()
  const base = parseHex(background).rgb
  return toHex(rgb.map((value, index) => value * alpha + (base[index] ?? 0) * (1 - alpha)) as Rgb)
}

const luminance = (hex: string) => {
  const linear = parseHex(hex).rgb.map((value) => {
    const channel = value / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0)
}

const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}

// Björn Ottosson's OKLab to linear sRGB matrices.
const oklchToHex = (l: number, c: number, h: number) => {
  const [a, b] = [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)]
  const [L, M, S] = [
    l + 0.3963377774 * a + 0.2158037573 * b,
    l - 0.1055613458 * a - 0.0638541728 * b,
    l - 0.0894841775 * a - 1.291485548 * b
  ].map((value) => value ** 3) as Rgb
  const linear: Rgb = [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S
  ]
  const gamma = (value: number) =>
    255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * Math.max(0, value) ** (1 / 2.4) - 0.055)
  return toHex(linear.map(gamma) as Rgb)
}

const parseColor = (value: unknown): string | null => {
  if (isHex(value)) return normalizeHex(value)
  if (typeof value !== 'string') return null
  const match = /^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/i.exec(value.trim())
  if (!match) return null
  const lightness = Number(match[1]) / (match[2] ? 100 : 1)
  return oklchToHex(lightness, Number(match[3]), Number(match[4]))
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r'])

// One pass on purpose: a regex here backtracks quadratically on unterminated comments. Mirrored in themes.rs.
const stripJsonc = (text: string) => {
  const out: Array<string> = []
  let comma = -1
  let index = 0
  while (index < text.length) {
    const char = text.charAt(index)
    const next = text.charAt(index + 1)
    if (char === '"') {
      let end = index + 1
      while (end < text.length && text.charAt(end) !== '"') end += text.charAt(end) === '\\' ? 2 : 1
      out.push(text.slice(index, end + 1))
      comma = -1
      index = end + 1
    } else if (char === '/' && next === '/') {
      const end = text.indexOf('\n', index)
      index = end === -1 ? text.length : end
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', index + 2)
      if (end === -1) throw new Error('A block comment is never closed')
      index = end + 2
    } else {
      if ((char === '}' || char === ']') && comma !== -1) out[comma] = ''
      if (char === ',') comma = out.length
      else if (!WHITESPACE.has(char)) comma = -1
      out.push(char)
      index += 1
    }
  }
  return out.join('')
}

export const parseJsonc = (text: string): unknown => JSON.parse(stripJsonc(text.replace(/^\uFEFF/, '')))

// Mirrored in themes.rs, which picks the package files to send by the same rules.
export const joinRelative = (fromFile: string, relative: string): string | null => {
  const segments = fromFile.split('/').slice(0, -1)
  for (const segment of relative.replaceAll('\\', '/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) return null
      segments.pop()
    } else segments.push(segment)
  }
  return segments.join('/')
}

type Reader = {
  read: (path: string) => string
  // `.tmTheme` token files are plist XML; only the app can read them (DOMParser).
  readTokenColors?: (path: string) => Array<TokenColor>
}

const MAX_INCLUDE_DEPTH = 8

// Included files come first, so the including theme's colours and rules win, as in VS Code.
export const loadTheme = (path: string, reader: Reader, seen: ReadonlyArray<string> = []): ThemeSource => {
  if (seen.includes(path)) throw new Error(`Theme includes contain a cycle at ${path}`)
  if (seen.length >= MAX_INCLUDE_DEPTH) throw new Error('Theme includes are nested too deeply')
  const file = parseJsonc(reader.read(path))
  if (!isRecord(file)) throw new Error(`${path} is not a theme object`)
  const include = typeof file.include === 'string' ? joinRelative(path, file.include) : null
  if (typeof file.include === 'string' && include === null) throw new Error(`${path} includes a file outside it`)
  const base = include ? loadTheme(include, reader, [...seen, path]) : { colors: {}, tokenColors: [] }
  const own = themeSource(file)
  let tokenColors = own.tokenColors
  const colors = { ...own.colors }
  if (typeof file.tokenColors === 'string') {
    const tokenPath = joinRelative(path, file.tokenColors)
    if (!tokenPath || !reader.readTokenColors) throw new Error(`${path} keeps its token colours in another format`)
    tokenColors = reader.readTokenColors(tokenPath)
    // VS Code turns a token file's unscoped rule into the editor's own colours.
    const plain = tokenColors.findLast((rule) => !rule.scope && rule.settings)
    if (isHex(plain?.settings?.foreground)) colors['editor.foreground'] ??= plain.settings.foreground
    if (isHex(plain?.settings?.background)) colors['editor.background'] ??= plain.settings.background
  }
  return { colors: { ...base.colors, ...colors }, tokenColors: [...base.tokenColors, ...tokenColors] }
}

// Security boundary: nothing but hex values and well-shaped rules may reach CSS from an imported file.
const themeSource = (file: Record<string, unknown>): ThemeSource => {
  const colors: Record<string, string> = {}
  if (isRecord(file.colors)) {
    for (const [key, value] of Object.entries(file.colors)) if (isHex(value)) colors[key] = value
  }
  const rules = Array.isArray(file.tokenColors) ? file.tokenColors : []
  const tokenColors = rules.slice(0, 4000).flatMap((rule): Array<TokenColor> => {
    if (!isRecord(rule) || !isRecord(rule.settings)) return []
    const scope =
      typeof rule.scope === 'string'
        ? rule.scope
        : Array.isArray(rule.scope)
          ? rule.scope.filter((item): item is string => typeof item === 'string')
          : undefined
    const { foreground, background } = rule.settings
    return [
      {
        ...(scope === undefined ? {} : { scope }),
        settings: {
          ...(isHex(foreground) ? { foreground } : {}),
          ...(isHex(background) ? { background } : {})
        }
      }
    ]
  })
  return { colors, tokenColors }
}

// VS Code's own defaults for keys a theme leaves out: its colour registries and the git extension's package.json.
const DEFAULTS: Readonly<Record<string, Record<Scheme, string>>> = {
  foreground: { dark: '#cccccc', light: '#616161' },
  descriptionForeground: { dark: '#ccccccb3', light: '#717171' },
  'editor.background': { dark: '#1e1e1e', light: '#fffffe' },
  'editor.foreground': { dark: '#bbbbbb', light: '#333333' },
  'editorWidget.background': { dark: '#252526', light: '#f3f3f3' },
  'list.activeSelectionBackground': { dark: '#04395e', light: '#0060c0' },
  'list.activeSelectionForeground': { dark: '#ffffff', light: '#ffffff' },
  'list.inactiveSelectionBackground': { dark: '#37373d', light: '#e4e6f1' },
  'list.hoverBackground': { dark: '#2a2d2e', light: '#f0f0f0' },
  'panel.border': { dark: '#80808059', light: '#80808059' },
  'input.background': { dark: '#3c3c3c', light: '#ffffff' },
  focusBorder: { dark: '#007fd4', light: '#0090f1' },
  'sideBar.background': { dark: '#252526', light: '#f3f3f3' },
  'titleBar.activeBackground': { dark: '#3c3c3c', light: '#dddddd' },
  'editorCursor.foreground': { dark: '#aeafad', light: '#000000' },
  'editor.selectionBackground': { dark: '#264f78', light: '#add6ff' },
  'editor.lineHighlightBorder': { dark: '#282828', light: '#eeeeee' },
  'editorLineNumber.foreground': { dark: '#858585', light: '#237893' },
  'editorLineNumber.activeForeground': { dark: '#c6c6c6', light: '#0b216f' },
  'editorError.foreground': { dark: '#f14c4c', light: '#e51400' },
  'editorWarning.foreground': { dark: '#cca700', light: '#bf8803' },
  'editorInfo.foreground': { dark: '#3794ff', light: '#1a85ff' },
  'gitDecoration.modifiedResourceForeground': { dark: '#e2c08d', light: '#895503' },
  'gitDecoration.addedResourceForeground': { dark: '#81b88b', light: '#587c0c' },
  'gitDecoration.deletedResourceForeground': { dark: '#c74e39', light: '#ad0707' },
  'gitDecoration.ignoredResourceForeground': { dark: '#8c8c8c', light: '#8e8e90' },
  'terminal.ansiBlack': { dark: '#000000', light: '#000000' },
  'terminal.ansiRed': { dark: '#cd3131', light: '#cd3131' },
  'terminal.ansiGreen': { dark: '#0dbc79', light: '#107c10' },
  'terminal.ansiYellow': { dark: '#e5e510', light: '#949800' },
  'terminal.ansiBlue': { dark: '#2472c8', light: '#0451a5' },
  'terminal.ansiMagenta': { dark: '#bc3fbc', light: '#bc05bc' },
  'terminal.ansiCyan': { dark: '#11a8cd', light: '#0598bc' },
  'terminal.ansiWhite': { dark: '#e5e5e5', light: '#555555' },
  'terminal.ansiBrightBlack': { dark: '#666666', light: '#666666' },
  'terminal.ansiBrightRed': { dark: '#f14c4c', light: '#f14c4c' },
  'terminal.ansiBrightGreen': { dark: '#23d18b', light: '#14ce14' },
  'terminal.ansiBrightYellow': { dark: '#f5f543', light: '#b5ba00' },
  'terminal.ansiBrightBlue': { dark: '#3b8eea', light: '#3b8eea' },
  'terminal.ansiBrightMagenta': { dark: '#d670d6', light: '#d670d6' },
  'terminal.ansiBrightCyan': { dark: '#29b8db', light: '#29b8db' },
  'terminal.ansiBrightWhite': { dark: '#e5e5e5', light: '#a5a5a5' }
}

// A fully transparent value counts as unset (Dark Modern's secondary button).
export const ui =
  (...keys: Array<string>): Resolve =>
  (theme) => {
    const own = keys.map((key) => theme.colors[key]).find((value) => isHex(value) && parseHex(value).alpha > 0)
    const value = own ?? keys.map((key) => DEFAULTS[key]?.[theme.scheme]).find(Boolean)
    if (!value) throw new Error(`Missing workbench colour ${keys.join(' / ')}`)
    return normalizeHex(value)
  }

// Must match VS Code: the longest matching selector wins, then the later rule. Descendant selectors are skipped.
export const scope =
  (name: string, fallback?: Resolve): Resolve =>
  (theme) => {
    let best: { length: number; foreground: string } | undefined
    for (const rule of theme.tokenColors) {
      const foreground = rule.settings?.foreground
      if (!isHex(foreground)) continue
      const selectors = Array.isArray(rule.scope) ? rule.scope : (rule.scope ?? '').split(',')
      for (const selector of selectors.map((item) => item.trim())) {
        if (!selector || selector.includes(' ')) continue
        if (name !== selector && !name.startsWith(`${selector}.`)) continue
        if (!best || selector.length >= best.length) best = { length: selector.length, foreground }
      }
    }
    const value = best?.foreground ?? fallback?.(theme) ?? ui('editor.foreground')(theme)
    return normalizeHex(value)
  }

const over =
  (resolve: Resolve, background: Resolve): Resolve =>
  (theme) =>
    flatten(resolve(theme), background(theme))

// CodeMirror cannot recolour selected text, so a selection paired with editor.selectionForeground is made see-through;
// it is then made opaque over the editor, so the selection lift and the readability check see what is drawn.
const selection: Resolve = (theme) => {
  const value = ui('editor.selectionBackground')(theme)
  const seeThrough =
    theme.colors['editor.selectionForeground'] && parseHex(value).alpha === 1 ? `${value.slice(0, 7)}40` : value
  return flatten(seeThrough, ui('editor.background')(theme))
}

const SELECTED_ROW_SURFACES = ['--background', '--card', '--sidebar', '--accent'] as const

const FOCUS_SURFACES = ['--background', '--card', '--sidebar', '--accent', '--secondary', '--input-background'] as const

const text = { min: 4.5, on: SELECTED_ROW_SURFACES }

const ring = { min: 3, on: FOCUS_SURFACES }

const SELECTION_MIN = 1.8

export const SELECTION_TEXT_MIN = 3

const TOKENS: ReadonlyArray<Token> = [
  { name: '--background', resolve: ui('editor.background') },
  { name: '--foreground', resolve: ui('editor.foreground') },
  { name: '--card', resolve: ui('editorWidget.background') },
  { name: '--card-foreground', resolve: ui('editor.foreground') },
  { name: '--popover', resolve: ui('editorWidget.background') },
  { name: '--popover-foreground', resolve: ui('editor.foreground') },
  { name: '--primary', resolve: ui('list.activeSelectionForeground', 'editor.foreground') },
  { name: '--primary-foreground', resolve: ui('editorWidget.background') },
  { name: '--secondary', resolve: ui('button.secondaryBackground', 'list.inactiveSelectionBackground') },
  { name: '--secondary-foreground', resolve: ui('list.activeSelectionForeground', 'editor.foreground') },
  { name: '--muted', resolve: ui('list.hoverBackground') },
  {
    name: '--muted-foreground',
    resolve: over(ui('descriptionForeground'), ui('editor.background')),
    lift: text
  },
  { name: '--accent', resolve: ui('list.activeSelectionBackground') },
  { name: '--accent-foreground', resolve: ui('list.activeSelectionForeground') },
  { name: '--destructive', resolve: ui('terminal.ansiRed') },
  { name: '--border', resolve: ui('panel.border') },
  { name: '--input', resolve: ui('panel.border') },
  { name: '--input-background', resolve: ui('input.background') },
  { name: '--ring', resolve: ui('focusBorder'), lift: ring },
  { name: '--chart-1', resolve: scope('entity.name.function') },
  { name: '--chart-2', resolve: scope('string') },
  { name: '--chart-3', resolve: scope('entity.name.type') },
  { name: '--chart-4', resolve: scope('keyword') },
  { name: '--chart-5', resolve: scope('support.function') },
  { name: '--sidebar', resolve: ui('sideBar.background') },
  {
    name: '--sidebar-foreground',
    resolve: over(ui('sideBar.foreground', 'foreground'), ui('sideBar.background')),
    lift: { min: 4.5, on: ['--sidebar', '--sidebar-accent'] }
  },
  { name: '--sidebar-primary', resolve: ui('list.activeSelectionForeground') },
  { name: '--sidebar-primary-foreground', resolve: ui('sideBar.background') },
  { name: '--sidebar-accent', resolve: ui('list.activeSelectionBackground') },
  { name: '--sidebar-accent-foreground', resolve: ui('list.activeSelectionForeground') },
  { name: '--sidebar-border', resolve: ui('panel.border') },
  { name: '--sidebar-ring', resolve: ui('focusBorder'), lift: ring },
  { name: '--titlebar', resolve: ui('titleBar.activeBackground') },
  'gap',
  { name: '--code-comment', resolve: scope('comment') },
  { name: '--code-keyword', resolve: scope('keyword') },
  { name: '--code-string', resolve: scope('string') },
  { name: '--code-number', resolve: scope('constant.numeric') },
  { name: '--code-function', resolve: scope('entity.name.function') },
  { name: '--code-support', resolve: scope('support.function') },
  { name: '--code-type', resolve: scope('entity.name.type') },
  { name: '--code-variable', resolve: scope('variable') },
  { name: '--code-attribute', resolve: scope('entity.other.attribute-name') },
  { name: '--code-operator', resolve: scope('keyword.operator') },
  { name: '--code-punctuation', resolve: scope('punctuation', ui('editor.foreground')) },
  { name: '--code-cursor', resolve: ui('editorCursor.foreground') },
  { name: '--code-selection', resolve: selection, lift: { min: SELECTION_MIN, on: ['--background'] } },
  { name: '--code-line-highlight', resolve: ui('editor.lineHighlightBackground', 'editor.lineHighlightBorder') },
  { name: '--code-line-number', resolve: ui('editorLineNumber.foreground') },
  { name: '--code-line-number-active', resolve: ui('editorLineNumber.activeForeground') },
  { name: '--code-error', resolve: ui('editorError.foreground') },
  { name: '--code-warning', resolve: ui('editorWarning.foreground') },
  { name: '--code-info', resolve: ui('editorInfo.foreground') },
  'gap',
  { name: '--git-modified', resolve: ui('gitDecoration.modifiedResourceForeground'), lift: text },
  { name: '--git-added', resolve: ui('gitDecoration.addedResourceForeground'), lift: text },
  { name: '--git-deleted', resolve: ui('gitDecoration.deletedResourceForeground'), lift: text },
  { name: '--git-ignored', resolve: ui('gitDecoration.ignoredResourceForeground'), lift: text },
  'gap',
  ...(
    [
      'Black',
      'Red',
      'Green',
      'Yellow',
      'Blue',
      'Magenta',
      'Cyan',
      'White',
      'BrightBlack',
      'BrightRed',
      'BrightGreen',
      'BrightYellow',
      'BrightBlue',
      'BrightMagenta',
      'BrightCyan',
      'BrightWhite'
    ] as const
  ).map((name) => ({
    name: `--ansi-${name.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()}`,
    resolve: ui(`terminal.ansi${name}`)
  }))
]

export const TOKEN_GROUPS: ReadonlyArray<ReadonlyArray<string>> = TOKENS.reduce<Array<Array<string>>>(
  (groups, token) => {
    if (token === 'gap') groups.push([])
    else groups.at(-1)?.push(token.name)
    return groups
  },
  [[]]
)

export const TOKEN_NAMES: ReadonlyArray<string> = TOKEN_GROUPS.flat()

export type TokenValues = Map<string, string>

export const mapTheme = (theme: Theme, mapping: Mapping = {}) => {
  const values: TokenValues = new Map()
  for (const token of TOKENS) {
    if (token !== 'gap') values.set(token.name, (mapping.map?.[token.name] ?? token.resolve)(theme))
  }
  // A see-through surface is checked over both bases it sits on.
  const surfaces = (name: string) =>
    ['--background', '--sidebar'].map((base) => flatten(values.get(name) ?? '', values.get(base) ?? '#000000'))
  const worstOn = (color: string, on: ReadonlyArray<string>) =>
    Math.min(...on.flatMap(surfaces).map((surface) => contrast(color, surface)))
  const target = theme.scheme === 'dark' ? '#ffffff' : '#000000'
  const lifted: Array<Lifted> = []
  for (const token of TOKENS) {
    if (token === 'gap' || !token.lift) continue
    const { min, on } = token.lift
    const own = surfaces(token.name)[0] ?? ''
    const fromRatio = worstOn(own, on)
    if (fromRatio >= min) continue
    const pinned = mapping.lifts?.[token.name]
    const steps = Array.from({ length: 100 }, (_, step) => mix(own, target, (step + 1) / 100))
    // Surfaces on both sides of the colour (a light row in a dark theme) can make `min` unreachable; take the best.
    const best = () =>
      [own, ...steps, '#000000', '#ffffff'].reduce((winner, candidate) =>
        worstOn(candidate, on) > worstOn(winner, on) ? candidate : winner
      )
    const to = pinned ?? steps.find((candidate) => worstOn(candidate, on) >= min) ?? best()
    if (to === own) continue
    values.set(token.name, to)
    lifted.push({ name: token.name, from: own, fromRatio, to, toRatio: worstOn(to, on), min })
  }
  return { values, lifted }
}

export const selectionTextContrast = (values: TokenValues) =>
  contrast(values.get('--foreground') ?? '#000000', values.get('--code-selection') ?? '#000000')

export const themeBlock = (selector: string, scheme: Scheme, values: ReadonlyMap<string, string>) => {
  const groups = TOKEN_GROUPS.map((group) =>
    group.filter((name) => values.has(name)).map((name) => `  ${name}: ${values.get(name)};`)
  )
  return `${selector} {\n  color-scheme: ${scheme};\n\n${groups.map((lines) => lines.join('\n')).join('\n\n')}\n}`
}

const T3_ROLES: Readonly<Record<string, string>> = {
  'editor.background': 'canvas',
  'editor.foreground': 'text',
  'editorWidget.background': 'surfaceRaised',
  'list.activeSelectionBackground': 'sidebarRowSelected',
  'list.activeSelectionForeground': 'sidebarForeground',
  'list.inactiveSelectionBackground': 'sidebarRowActive',
  'list.hoverBackground': 'sidebarRowHover',
  'button.secondaryBackground': 'secondary',
  descriptionForeground: 'textMuted',
  'panel.border': 'border',
  'input.background': 'toolbarControl',
  focusBorder: 'focus',
  'sideBar.background': 'sidebar',
  'sideBar.foreground': 'sidebarForeground',
  'titleBar.activeBackground': 'chrome',
  'editorCursor.foreground': 'terminalCursor',
  'editor.selectionBackground': 'terminalSelection',
  'editor.lineHighlightBackground': 'muted',
  'editorLineNumber.foreground': 'placeholder',
  'editorLineNumber.activeForeground': 'text',
  'terminal.ansiRed': 'error'
}

export const isT3Palette = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && ['canvas', 'text', 'sidebar'].every((role) => typeof value[role] === 'string')

export const t3PaletteTheme = (palette: Record<string, unknown>, syntax: ThemeSource): ThemeSource => {
  const colors: Record<string, string> = {}
  for (const [key, role] of Object.entries(T3_ROLES)) {
    const value = parseColor(palette[role])
    if (value) colors[key] = value
  }
  return { colors, tokenColors: syntax.tokenColors }
}

export const schemeOf = (kind: unknown): Scheme | null => {
  if (kind === 'vs' || kind === 'light' || kind === 'hc-light') return 'light'
  if (kind === 'vs-dark' || kind === 'dark' || kind === 'hc-black') return 'dark'
  return null
}

export const guessScheme = (source: ThemeSource): Scheme => {
  const background = source.colors['editor.background']
  return background && luminance(flatten(background, '#808080')) > 0.4 ? 'light' : 'dark'
}
