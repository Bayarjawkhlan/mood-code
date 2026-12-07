import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Rgb = [number, number, number]

type Scheme = 'dark' | 'light'

type TokenColor = { scope?: string | string[]; settings?: { foreground?: string } }

type ThemeFile = { include?: string; colors?: Record<string, string>; tokenColors?: TokenColor[] }

type Theme = { scheme: Scheme; colors: Record<string, string>; tokenColors: TokenColor[] }

type Resolve = (theme: Theme) => string

// A colour that must keep `min`:1 against every listed surface of the same variant.
type Lift = { min: number; on: readonly string[] }

type Token = { name: string; resolve: Resolve; lift?: Lift } | 'gap'

type Variant = {
  id: string
  file: string
  scheme: Scheme
  map?: Readonly<Record<string, Resolve>>
  lifts?: Readonly<Record<string, string>>
}

const root = dirname(fileURLToPath(import.meta.url))
const output = join(root, '../../src/styles/themes.css')

const stripJsonc = (text: string) =>
  text
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_match, string: string | undefined) => string ?? '')
    .replace(/,(\s*[}\]])/g, '$1')

// Included files come first, so the including theme's colours and rules win, as in VS Code.
const load = (file: string): Omit<Theme, 'scheme'> => {
  const theme = JSON.parse(stripJsonc(readFileSync(join(root, 'source', file), 'utf8'))) as ThemeFile
  const base = theme.include ? load(join(dirname(file), theme.include)) : { colors: {}, tokenColors: [] }
  return {
    colors: { ...base.colors, ...theme.colors },
    tokenColors: [...base.tokenColors, ...(theme.tokenColors ?? [])]
  }
}

const parseHex = (hex: string): { rgb: Rgb; alpha: number } => {
  const digits = hex.replace('#', '')
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits
  const channel = (index: number) => parseInt(full.slice(index * 2, index * 2 + 2), 16)
  return { rgb: [channel(0), channel(1), channel(2)], alpha: full.length === 8 ? channel(3) / 255 : 1 }
}

const toHex = (rgb: Rgb) => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`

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

// VS Code's own defaults for keys a theme leaves out: its colour registries and the git extension's package.json.
const DEFAULTS: Readonly<Record<string, Record<Scheme, string>>> = {
  foreground: { dark: '#cccccc', light: '#616161' },
  descriptionForeground: { dark: '#ccccccb3', light: '#717171' },
  'list.activeSelectionBackground': { dark: '#04395e', light: '#0060c0' },
  'list.activeSelectionForeground': { dark: '#ffffff', light: '#ffffff' },
  'list.inactiveSelectionBackground': { dark: '#37373d', light: '#e4e6f1' },
  'list.hoverBackground': { dark: '#2a2d2e', light: '#f0f0f0' },
  'editorCursor.foreground': { dark: '#aeafad', light: '#000000' },
  'editor.selectionBackground': { dark: '#264f78', light: '#add6ff' },
  'editor.lineHighlightBorder': { dark: '#282828', light: '#eeeeee' },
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

// The first key the theme sets wins; a fully transparent value counts as unset (Dark Modern's secondary button).
const ui =
  (...keys: string[]): Resolve =>
  (theme) => {
    const own = keys.map((key) => theme.colors[key]).find((value) => value && parseHex(value).alpha > 0)
    const value = own ?? keys.map((key) => DEFAULTS[key]?.[theme.scheme]).find(Boolean)
    if (!value) throw new Error(`Missing workbench colour ${keys.join(' / ')}`)
    return value.toLowerCase()
  }

// TextMate matching as in VS Code: a rule selector matches the scope itself or a parent (`constant` matches
// `constant.numeric`); the longest selector wins, then the later rule. fontStyle-only and descendant rules are skipped.
const scope =
  (name: string, fallback?: Resolve): Resolve =>
  (theme) => {
    let best: { length: number; foreground: string } | undefined
    for (const rule of theme.tokenColors) {
      const foreground = rule.settings?.foreground
      if (!foreground) continue
      const selectors = Array.isArray(rule.scope) ? rule.scope : (rule.scope ?? '').split(',')
      for (const selector of selectors.map((item) => item.trim())) {
        if (!selector || selector.includes(' ')) continue
        if (name !== selector && !name.startsWith(`${selector}.`)) continue
        if (!best || selector.length >= best.length) best = { length: selector.length, foreground }
      }
    }
    const value = best?.foreground ?? fallback?.(theme)
    if (!value) throw new Error(`Missing token colour for scope ${name}`)
    return value.toLowerCase()
  }

const over =
  (resolve: Resolve, background: Resolve): Resolve =>
  (theme) =>
    flatten(resolve(theme), background(theme))

// CodeMirror cannot recolour selected text, so a selection paired with editor.selectionForeground is made see-through.
const selection: Resolve = (theme) => {
  const value = ui('editor.selectionBackground')(theme)
  return theme.colors['editor.selectionForeground'] && parseHex(value).alpha === 1 ? `${value.slice(0, 7)}40` : value
}

const SELECTED_ROW_SURFACES = ['--background', '--card', '--sidebar', '--accent'] as const

const FOCUS_SURFACES = ['--background', '--card', '--sidebar', '--accent', '--secondary', '--input-background'] as const

const text = { min: 4.5, on: SELECTED_ROW_SURFACES }

const ring = { min: 3, on: FOCUS_SURFACES }

const TOKENS: readonly Token[] = [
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
  { name: '--code-selection', resolve: selection },
  { name: '--code-line-highlight', resolve: ui('editor.lineHighlightBackground', 'editor.lineHighlightBorder') },
  { name: '--code-line-number', resolve: ui('editorLineNumber.foreground') },
  { name: '--code-line-number-active', resolve: ui('editorLineNumber.activeForeground') },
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

// Theme keeps the mapping and lifts ADR 0008 chose for it, so the default theme does not shift.
const THEME_FAMILY = {
  map: {
    '--secondary': ui('button.background'),
    '--muted-foreground': scope('comment'),
    '--git-modified': scope('entity.name.type'),
    '--git-added': scope('string'),
    '--git-deleted': scope('variable')
  },
  lifts: {
    '--muted-foreground': '#959ba7',
    '--sidebar-foreground': '#959ba7',
    '--ring': '#6b9cff',
    '--sidebar-ring': '#6b9cff',
    '--git-deleted': '#f47285',
    '--git-ignored': '#9298a3'
  }
}

// Ids are the `theme` setting's values (`THEMES` in src/features/settings/constants.ts); the first is `:root`.
const VARIANTS: readonly Variant[] = [
  { id: 'theme', file: 'theme/Theme.json', scheme: 'dark', ...THEME_FAMILY },
  { id: 'theme-darker', file: 'theme/ThemeDarker.json', scheme: 'dark', ...THEME_FAMILY },
  { id: 'github-dark-default', file: 'primer/dark-default.json', scheme: 'dark' },
  { id: 'github-dark-dimmed', file: 'primer/dark-dimmed.json', scheme: 'dark' },
  { id: 'github-dark-high-contrast', file: 'primer/dark-high-contrast.json', scheme: 'dark' },
  { id: 'github-light-default', file: 'primer/light-default.json', scheme: 'light' },
  { id: 'github-light-high-contrast', file: 'primer/light-high-contrast.json', scheme: 'light' },
  { id: 'dark-modern', file: 'vscode/dark_modern.json', scheme: 'dark' },
  { id: 'light-modern', file: 'vscode/light_modern.json', scheme: 'light' },
  {
    id: 'monokai',
    file: 'vscode/monokai-color-theme.json',
    scheme: 'dark',
    // Its active selection (#75715e) is too light for any coloured text on a selected row to stay readable.
    map: {
      '--accent': ui('list.inactiveSelectionBackground'),
      '--sidebar-accent': ui('list.inactiveSelectionBackground')
    }
  }
]

type Lifted = { name: string; from: string; fromRatio: number; to: string; toRatio: number }

const build = (variant: Variant) => {
  const theme: Theme = { scheme: variant.scheme, ...load(variant.file) }
  const values = new Map<string, string>()
  for (const token of TOKENS) {
    if (token !== 'gap') values.set(token.name, (variant.map?.[token.name] ?? token.resolve)(theme))
  }
  // A see-through surface is checked over both bases it sits on.
  const surfaces = (name: string) =>
    ['--background', '--sidebar'].map((base) => flatten(values.get(name) ?? '', values.get(base) ?? '#000000'))
  const worstOn = (color: string, on: readonly string[]) =>
    Math.min(...on.flatMap(surfaces).map((surface) => contrast(color, surface)))
  const target = variant.scheme === 'dark' ? '#ffffff' : '#000000'
  const lifted: Lifted[] = []
  for (const token of TOKENS) {
    if (token === 'gap' || !token.lift) continue
    const { min, on } = token.lift
    const own = surfaces(token.name)[0] ?? ''
    const fromRatio = worstOn(own, on)
    if (fromRatio >= min) continue
    const pinned = variant.lifts?.[token.name]
    const steps = Array.from({ length: 100 }, (_, step) => mix(own, target, (step + 1) / 100))
    const to = pinned ?? steps.find((candidate) => worstOn(candidate, on) >= min)
    const toRatio = to ? worstOn(to, on) : 0
    if (!to || toRatio < min) throw new Error(`${variant.id} ${token.name} cannot be lifted to ${min}:1`)
    values.set(token.name, to)
    lifted.push({ name: token.name, from: own, fromRatio, to, toRatio })
  }
  return { values, lifted }
}

const variants = VARIANTS.map((variant) => ({ ...variant, ...build(variant) }))

const blocks = variants.map(({ id, scheme, values }, index) => {
  const selector = index === 0 ? `:root,\n[data-theme="${id}"]` : `[data-theme="${id}"]`
  const lines = TOKENS.map((token) => (token === 'gap' ? '' : `  ${token.name}: ${values.get(token.name)};`))
  return `${selector} {\n  color-scheme: ${scheme};\n\n${lines.join('\n')}\n}`
})

writeFileSync(
  output,
  [
    '/* Generated by scripts/themes/generate.ts from scripts/themes/source (MIT: Mhammed Talhaouy, GitHub, Microsoft).\n' +
      '   Run `pnpm themes`; do not edit. */',
    ...blocks
  ].join('\n\n') + '\n'
)

for (const { id, lifted } of variants) {
  for (const { name, from, fromRatio, to, toRatio } of lifted)
    console.log(`${id}: ${name} ${from} (${fromRatio.toFixed(2)}:1) -> ${to} (${toRatio.toFixed(2)}:1)`)
}
console.log(`Wrote ${output}`)
