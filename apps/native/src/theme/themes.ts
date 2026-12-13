import { THEME_FAMILIES, THEME_VARIANTS, type ThemeFamilyId, type ThemeVariant } from '@mood-code/themes'

import { PALETTES, type Palette } from '@/theme/palette'

type Scheme = Palette['scheme']

function parse(hex: string) {
  const digits = hex.replace('#', '')
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits.slice(0, 6)
  const value = Number.parseInt(full, 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255] as const
}

// `amount` of `from`, the rest `to`.
function mix(from: string, to: string, amount: number) {
  const a = parse(from)
  const b = parse(to)
  const channel = (index: 0 | 1 | 2) =>
    Math.round(a[index] * amount + b[index] * (1 - amount))
      .toString(16)
      .padStart(2, '0')
  return `#${channel(0)}${channel(1)}${channel(2)}`
}

function isLight(hex: string) {
  const [red, green, blue] = parse(hex)
  return 0.299 * red + 0.587 * green + 0.114 * blue > 150
}

function fromVariant({ scheme, tokens }: ThemeVariant): Palette {
  const base = PALETTES[scheme]
  const token = (name: string, fallback: string) => tokens[name] ?? fallback
  const background = token('--background', base.background)
  const text = token('--accent-foreground', base.text)
  const secondary = token('--muted-foreground', base.textSecondary)
  const tint = token('--ring', base.tint)
  const border = token('--border', base.rule)
  const warning = token('--git-modified', base.warning)
  const danger = token('--destructive', base.danger)
  const success = token('--git-added', base.success)
  const working = token('--chart-1', base.working)
  const foreground = token('--foreground', base.syntax.text)
  const added = token('--git-added', success)
  const modified = token('--git-modified', warning)
  const deleted = token('--git-deleted', danger)
  return {
    ...base,
    scheme,
    background,
    surfaceCode: token('--card', base.surfaceCode),
    surfaceGroup: token('--muted', base.surfaceGroup),
    glass: token('--muted', base.glass),
    selected: border,
    separator: mix(border, background, 0.6),
    rule: border,
    text,
    textSecondary: secondary,
    textTertiary: mix(secondary, background, 0.8),
    textDisabled: mix(secondary, background, 0.55),
    chevron: mix(secondary, background, 0.55),
    tint,
    tintMuted: mix(tint, background, 0.25),
    onTint: isLight(tint) ? '#141417' : '#FFFFFF',
    working,
    warning,
    warningSurface: mix(warning, background, 0.14),
    danger,
    dangerSurface: mix(danger, background, 0.14),
    success,
    merged: token('--chart-4', base.merged),
    rail: token('--sidebar', base.rail),
    panel: token('--card', base.panel),
    raise: mix(foreground, background, 0.07),
    line: border,
    line2: mix(foreground, border, 0.14),
    fg2: mix(foreground, secondary, 0.7),
    signal: tint,
    ok: added,
    warn: modified,
    bad: deleted,
    grabber: mix(secondary, background, 0.55),
    userBubble: mix(text, background, 0.07),
    brandCodex: text,
    fileMarkdown: success,
    fileCode: working,
    syntax: {
      text: token('--foreground', base.syntax.text),
      lineNumber: token('--code-line-number', base.syntax.lineNumber),
      keyword: token('--code-keyword', base.syntax.keyword),
      string: token('--code-string', base.syntax.string),
      comment: token('--code-comment', base.syntax.comment),
      number: token('--code-number', base.syntax.number),
      function: token('--code-function', base.syntax.function),
      type: token('--code-type', base.syntax.type),
      variable: token('--code-variable', base.syntax.variable),
      heading: token('--code-function', base.syntax.heading),
      punctuation: token('--code-attribute', base.syntax.punctuation),
      link: token('--code-function', base.syntax.link)
    },
    terminal: {
      background: token('--card', base.terminal.background),
      foreground: token('--foreground', base.terminal.foreground),
      cursor: token('--code-cursor', base.terminal.cursor),
      selection: token('--code-selection', base.terminal.selection),
      black: token('--ansi-black', base.terminal.black),
      red: token('--ansi-red', base.terminal.red),
      green: token('--ansi-green', base.terminal.green),
      yellow: token('--ansi-yellow', base.terminal.yellow),
      blue: token('--ansi-blue', base.terminal.blue),
      magenta: token('--ansi-magenta', base.terminal.magenta),
      cyan: token('--ansi-cyan', base.terminal.cyan),
      white: token('--ansi-white', base.terminal.white),
      brightBlack: token('--ansi-bright-black', base.terminal.brightBlack),
      brightRed: token('--ansi-bright-red', base.terminal.brightRed),
      brightGreen: token('--ansi-bright-green', base.terminal.brightGreen),
      brightYellow: token('--ansi-bright-yellow', base.terminal.brightYellow),
      brightBlue: token('--ansi-bright-blue', base.terminal.brightBlue),
      brightMagenta: token('--ansi-bright-magenta', base.terminal.brightMagenta),
      brightCyan: token('--ansi-bright-cyan', base.terminal.brightCyan),
      brightWhite: token('--ansi-bright-white', base.terminal.brightWhite)
    }
  }
}

const cache = new Map<string, Palette>()

export function paletteFor(familyId: ThemeFamilyId, scheme: Scheme): Palette {
  const family = THEME_FAMILIES.find((candidate) => candidate.id === familyId)
  const variantId = family?.[scheme] ?? null
  const variant = variantId ? THEME_VARIANTS[variantId] : undefined
  if (!variant) return PALETTES[scheme]
  const key = `${familyId}:${scheme}`
  const cached = cache.get(key)
  if (cached) return cached
  const palette = fromVariant(variant)
  cache.set(key, palette)
  return palette
}
