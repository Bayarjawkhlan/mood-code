import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Rgb = [number, number, number]

type TokenColor = { scope?: string | string[]; settings?: { foreground?: string } }

type ThemeFile = { colors: Record<string, string>; tokenColors: TokenColor[] }

type Resolve = (theme: ThemeFile) => string

// A colour that must keep `min`:1 against every listed surface of the same variant; `lift` replaces it when it fails.
type Lift = { lift: string; min: number; on: readonly string[] }

type Token = { name: string; resolve: Resolve; lift?: Lift } | 'gap'

// Ids are also the values of the `theme` setting (`THEMES` in src/features/settings/constants.ts).
const VARIANTS = [
  { id: 'theme', file: 'Theme.json' },
  { id: 'theme-flat', file: 'ThemeFlat.json' },
  { id: 'theme-mix', file: 'ThemeMix.json' },
  { id: 'theme-darker', file: 'ThemeDarker.json' }
] as const

const root = dirname(fileURLToPath(import.meta.url))
const output = join(root, '../../src/styles/themes.css')

const stripJsonc = (text: string) =>
  text
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_match, string: string | undefined) => string ?? '')
    .replace(/,(\s*[}\]])/g, '$1')

const load = (file: string): ThemeFile => JSON.parse(stripJsonc(readFileSync(join(root, 'source', file), 'utf8')))

const parseHex = (hex: string): { rgb: Rgb; alpha: number } => {
  const digits = hex.replace('#', '')
  const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits
  const channel = (index: number) => parseInt(full.slice(index * 2, index * 2 + 2), 16)
  return { rgb: [channel(0), channel(1), channel(2)], alpha: full.length === 8 ? channel(3) / 255 : 1 }
}

const toHex = (rgb: Rgb) => `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('')}`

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

const ui =
  (key: string): Resolve =>
  (theme) => {
    const value = theme.colors[key]
    if (!value) throw new Error(`Missing workbench colour ${key}`)
    return value.toLowerCase()
  }

// The last rule naming the exact scope with a foreground wins, as in VS Code; fontStyle-only rules are skipped.
const scope =
  (name: string, fallback?: Resolve): Resolve =>
  (theme) => {
    const rules = theme.tokenColors.filter((rule) => {
      const scopes = Array.isArray(rule.scope) ? rule.scope : (rule.scope ?? '').split(',')
      return rule.settings?.foreground && scopes.some((item) => item.trim() === name)
    })
    const value = rules.at(-1)?.settings?.foreground ?? fallback?.(theme)
    if (!value) throw new Error(`Missing token colour for scope ${name}`)
    return value.toLowerCase()
  }

const over =
  (resolve: Resolve, background: Resolve): Resolve =>
  (theme) =>
    flatten(resolve(theme), background(theme))

const SELECTED_ROW_SURFACES = ['--background', '--card', '--sidebar', '--accent'] as const

const FOCUS_SURFACES = ['--background', '--card', '--sidebar', '--accent', '--secondary', '--input-background'] as const

const ring = { lift: '#6b9cff', min: 3, on: FOCUS_SURFACES }

const TOKENS: readonly Token[] = [
  { name: '--background', resolve: ui('editor.background') },
  { name: '--foreground', resolve: ui('editor.foreground') },
  { name: '--card', resolve: ui('editorWidget.background') },
  { name: '--card-foreground', resolve: ui('editor.foreground') },
  { name: '--popover', resolve: ui('editorWidget.background') },
  { name: '--popover-foreground', resolve: ui('editor.foreground') },
  { name: '--primary', resolve: ui('list.activeSelectionForeground') },
  { name: '--primary-foreground', resolve: ui('editorWidget.background') },
  { name: '--secondary', resolve: ui('button.background') },
  { name: '--secondary-foreground', resolve: ui('list.activeSelectionForeground') },
  { name: '--muted', resolve: ui('list.hoverBackground') },
  {
    name: '--muted-foreground',
    resolve: scope('comment'),
    lift: { lift: '#959ba7', min: 4.5, on: SELECTED_ROW_SURFACES }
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
    resolve: over(ui('sideBar.foreground'), ui('sideBar.background')),
    lift: { lift: '#959ba7', min: 4.5, on: ['--sidebar', '--sidebar-accent'] }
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
  { name: '--code-selection', resolve: ui('editor.selectionBackground') },
  { name: '--code-line-highlight', resolve: ui('editor.lineHighlightBackground') },
  { name: '--code-line-number', resolve: ui('editorLineNumber.foreground') },
  { name: '--code-line-number-active', resolve: ui('editorLineNumber.activeForeground') },
  'gap',
  { name: '--git-modified', resolve: scope('entity.name.type') },
  { name: '--git-added', resolve: scope('string') },
  {
    name: '--git-deleted',
    resolve: scope('variable'),
    lift: { lift: '#f47285', min: 4.5, on: SELECTED_ROW_SURFACES }
  },
  {
    name: '--git-ignored',
    resolve: ui('gitDecoration.ignoredResourceForeground'),
    lift: { lift: '#9298a3', min: 4.5, on: SELECTED_ROW_SURFACES }
  },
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

type Lifted = { name: string; from: string; fromRatio: number; to: string; toRatio: number }

const build = (theme: ThemeFile) => {
  const values = new Map<string, string>()
  for (const token of TOKENS) if (token !== 'gap') values.set(token.name, token.resolve(theme))
  const surface = (name: string) => flatten(values.get(name) ?? '', values.get('--background') ?? '#000000')
  const worstOn = (color: string, on: readonly string[]) => Math.min(...on.map((name) => contrast(color, surface(name))))
  const lifted: Lifted[] = []
  for (const token of TOKENS) {
    if (token === 'gap' || !token.lift) continue
    const own = surface(token.name)
    const fromRatio = worstOn(own, token.lift.on)
    if (fromRatio >= token.lift.min) continue
    const toRatio = worstOn(token.lift.lift, token.lift.on)
    if (toRatio < token.lift.min) throw new Error(`${token.name} lift ${token.lift.lift} is still under ${token.lift.min}:1`)
    values.set(token.name, token.lift.lift)
    lifted.push({ name: token.name, from: own, fromRatio, to: token.lift.lift, toRatio })
  }
  return { values, lifted }
}

const variants = VARIANTS.map((variant) => ({ ...variant, ...build(load(variant.file)) }))

const blocks = variants.map(({ id, values }, index) => {
  const selector = index === 0 ? `:root,\n[data-theme="${id}"]` : `[data-theme="${id}"]`
  const lines = TOKENS.map((token) => (token === 'gap' ? '' : `  ${token.name}: ${values.get(token.name)};`))
  return `${selector} {\n${lines.join('\n')}\n}`
})

writeFileSync(
  output,
  [
    '/* Generated by scripts/themes/generate.ts from scripts/themes/source (MIT, Mhammed Talhaouy). Run `pnpm themes`; do not edit. */',
    ...blocks
  ].join('\n\n') + '\n'
)

for (const { id, lifted } of variants) {
  for (const { name, from, fromRatio, to, toRatio } of lifted)
    console.log(`${id}: ${name} ${from} (${fromRatio.toFixed(2)}:1) -> ${to} (${toRatio.toFixed(2)}:1)`)
}
console.log(`Wrote ${output}`)
