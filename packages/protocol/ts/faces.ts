import type { FaceCharacter, FaceColor } from './generated/index.ts'

export const FACE_SIZE = 32

export type FacePaint = 'skin' | 'ink' | 'paper'

// Drawn in order on a square of FACE_SIZE. Lines have round caps and joins and no fill.
export type FaceShape =
  | { kind: 'path'; d: string; fill: FacePaint }
  | { kind: 'line'; d: string; stroke: FacePaint; width: number }
  | { kind: 'circle'; cx: number; cy: number; r: number; fill: FacePaint; stroke?: FacePaint; width?: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; fill: FacePaint; opacity: number }

const ROUND = 'M16 2.5a13.5 13.5 0 1 1 0 27a13.5 13.5 0 0 1 0-27z'

const body = (d: string): FaceShape => ({ kind: 'path', d, fill: 'skin' })

const inkPath = (d: string): FaceShape => ({ kind: 'path', d, fill: 'ink' })

const line = (d: string, width = 2.4): FaceShape => ({ kind: 'line', d, stroke: 'ink', width })

const dot = (cx: number, cy: number, r = 1.9): FaceShape => ({ kind: 'circle', cx, cy, r, fill: 'ink' })

const eye = (cx: number, cy: number, r: number, look: readonly [number, number] = [0, 0]): Array<FaceShape> => [
  { kind: 'circle', cx, cy, r, fill: 'paper' },
  dot(cx + look[0], cy + look[1], r * 0.52)
]

export const FACE_DRAWINGS: Record<FaceCharacter, ReadonlyArray<FaceShape>> = {
  calm: [body(ROUND), line('M7.6 14.5q2.6 2.8 5.2 0M19.2 14.5q2.6 2.8 5.2 0M12.6 21.2q3.4 2.6 6.8 0')],
  cheery: [
    body(
      'M16.0 3.4A4.2 4.2 0 0 1 23.4 5.8A4.2 4.2 0 0 1 28.0 12.1A4.2 4.2 0 0 1 28.0 19.9A4.2 4.2 0 0 1 23.4 26.2A4.2 4.2 0 0 1 16.0 28.6A4.2 4.2 0 0 1 8.6 26.2A4.2 4.2 0 0 1 4.0 19.9A4.2 4.2 0 0 1 4.0 12.1A4.2 4.2 0 0 1 8.6 5.8A4.2 4.2 0 0 1 16.0 3.4z'
    ),
    line('M8.4 13.4q2.2-3 4.4 0M19.2 13.4q2.2-3 4.4 0'),
    inkPath('M9.3 17.3h13.4a6.7 6.7 0 0 1-13.4 0z')
  ],
  sleepy: [
    body('M8.5 28.5a7 7 0 0 1-2-13.7A9.8 9.8 0 0 1 24.5 12.1a8.3 8.3 0 0 1-1 16.4z'),
    line('M8.3 18.5h4.6M18 18.5h4.6'),
    dot(15.5, 23.7, 2),
    { kind: 'line', d: 'M24.5 2.5h4.5l-4.5 5h4.5', stroke: 'skin', width: 2 }
  ],
  curious: [
    body(ROUND),
    ...eye(11, 15, 5.2, [1, -0.8]),
    ...eye(22, 16, 3.3, [0.6, -0.5]),
    line('M19.6 10.2q2.6-2 4.8.2', 2.2),
    line('M14.5 24h4.5')
  ],
  grumpy: [
    body('M7.5 4h17A4.5 4.5 0 0 1 29 8.5v15a4.5 4.5 0 0 1-4.5 4.5h-17A4.5 4.5 0 0 1 3 23.5v-15A4.5 4.5 0 0 1 7.5 4z'),
    line('M7.3 11l6 2.9M24.7 11l-6 2.9', 2.8),
    dot(11, 16.8),
    dot(21, 16.8),
    line('M11.5 23.8q4.5-3.6 9 0')
  ],
  startled: [
    body('M13.2 5.4L12.5 1l3.5 2.8L19.5 1l-.7 4.4C25 7 28 13 28 18.5 28 25 23 30 16 30S4 25 4 18.5C4 13 7 7 13.2 5.4z'),
    ...eye(10.7, 15.5, 4.2),
    ...eye(21.3, 15.5, 4.2),
    inkPath('M16 21.4a2.5 2.9 0 1 1 0 5.8a2.5 2.9 0 0 1 0-5.8z')
  ],
  focused: [
    body('M16 2l12.2 7v14L16 30 3.8 23V9z'),
    { kind: 'circle', cx: 10.3, cy: 15, r: 4.6, fill: 'paper', stroke: 'ink', width: 2.2 },
    { kind: 'circle', cx: 21.7, cy: 15, r: 4.6, fill: 'paper', stroke: 'ink', width: 2.2 },
    line('M14.9 14.4q1.1-.8 2.2 0', 2.2),
    dot(11.3, 15.4, 1.7),
    dot(20.7, 15.4, 1.7),
    line('M13.2 23.8h5.6')
  ],
  shy: [
    body('M16 3c7.5 0 12.5 5.2 12.5 13.5 0 9-4.5 12.5-12.5 12.5S3.5 25.5 3.5 16.5C3.5 8.2 8.5 3 16 3z'),
    { kind: 'ellipse', cx: 7.8, cy: 20.2, rx: 2.8, ry: 2, fill: 'ink', opacity: 0.25 },
    { kind: 'ellipse', cx: 20.6, cy: 20.2, rx: 3.2, ry: 2, fill: 'ink', opacity: 0.25 },
    dot(8.6, 15, 2.2),
    dot(17.6, 15, 2.2),
    line('M11.9 21.6q1.5 1.5 3 0', 2.2)
  ],
  sly: [
    body('M2.5 2.5l9.2 6.3h8.6l9.2-6.3v11c0 3.6-1.4 6.3-4 8.7L16 30.5l-9.5-8.3c-2.6-2.4-4-5.1-4-8.7z'),
    inkPath('M7 13.2h7a3.5 3.5 0 0 1-7 0zM18 13.2h7a3.5 3.5 0 0 1-7 0z'),
    line('M12.5 21.8q4 1.9 7.5-1.8')
  ],
  proud: [
    body('M3 7l7 5 6-8.5L22 12l7-5v17.5a4.5 4.5 0 0 1-4.5 4.5h-17A4.5 4.5 0 0 1 3 24.5z'),
    line('M7.8 18q2.3-3 4.6 0M19.6 18q2.3-3 4.6 0'),
    line('M11 23.2q5 3.2 10 0')
  ],
  frazzled: [
    body(
      'M16 .8l3 5.8 5.4-3.4-.5 6.3 6.5.2-3.6 5.3 5 4-6 2 1.7 6.2-6.2-1.4L18.5 31 15 26.3 9.8 30l-.6-6.2-6.3.5 2.7-5.7L.6 14.6l6-1.9L4.5 6.8l6.2 1z'
    ),
    ...eye(11.5, 14.8, 3.7),
    ...eye(20.8, 14.8, 2.7),
    line('M10.5 21.8l2.7-1.7 2.8 2.3 2.8-2.3 2.7 1.7', 2.2)
  ],
  cool: [
    body('M16 2.5c9 0 13.3 4.5 13.3 13.5S25 29.5 16 29.5 2.7 25 2.7 16 7 2.5 16 2.5z'),
    inkPath(
      'M5 11h22v2l-.8 3.4a3.5 3.5 0 0 1-3.4 2.8h-1.5a3.5 3.5 0 0 1-3.4-2.7L17.3 14h-2.6l-.6 2.5a3.5 3.5 0 0 1-3.4 2.7H9.2a3.5 3.5 0 0 1-3.4-2.8L5 13z'
    ),
    line('M14 24.6q4 1 6.6-1.9')
  ],
  dreamy: [
    body('M19.5 1C19 6 28.5 9.5 28.5 18.5 28.5 25.5 23 30 16 30S3.5 25.5 3.5 18.5C3.5 9.5 14.5 9 19.5 1z'),
    ...eye(10.8, 17, 3.9, [0.9, -1.7]),
    ...eye(20.8, 17, 3.9, [0.9, -1.7]),
    line('M13.5 24.2q2.3 1.9 4.6 0')
  ],
  chatty: [
    body(
      'M7.5 3h17A4.5 4.5 0 0 1 29 7.5v13a4.5 4.5 0 0 1-4.5 4.5H15l-7.5 6v-6A4.5 4.5 0 0 1 3 20.5v-13A4.5 4.5 0 0 1 7.5 3z'
    ),
    dot(10.5, 10.8, 2.1),
    dot(21.5, 10.8, 2.1),
    inkPath('M16 14.6c3.3 0 5.2 1 5.2 3s-2 4.2-5.2 4.2-5.2-2.2-5.2-4.2 1.9-3 5.2-3z')
  ],
  picky: [
    body('M4 2.5L11 7.5a16 16 0 0 1 10 0l7-5 .8 14.5c0 7.5-5.8 12.5-12.8 12.5S3.2 24.5 3.2 17z'),
    line('M7.5 14.8h5.4M19.1 14.8h5.4', 2.6),
    dot(11.3, 16.5, 1.7),
    dot(22.9, 16.5, 1.7),
    line('M12.2 22.8q1.9 2 3.8-.4 1.9 2.4 3.8.4', 2.2)
  ],
  winky: [
    body(
      'M15 7.5C14.6 4 11.5 2 8 2.3 8.5 5 10.3 7 12.6 7.8 7 9.3 3.5 13.5 3.5 18.8 3.5 25.5 9 30 16 30s12.5-4.5 12.5-11.2S23 7.5 15 7.5z'
    ),
    dot(11, 16.5, 2.2),
    line('M18.7 16.8l5.3-1.5M18.9 17l5 1.3', 2.2),
    line('M11 22.2q5 2.6 10 0'),
    inkPath('M16.5 23.5h4v1.8a2 2 0 0 1-4 0z')
  ]
}

export type FaceAnsi = 'red' | 'yellow' | 'green' | 'cyan' | 'blue' | 'magenta' | 'white'

// One of the theme's terminal colours, or `share` percent of it mixed in OKLCH with `rest`.
export type FaceHue = { from: FaceAnsi; mix?: { share: number; rest: FaceAnsi } }

export const FACE_HUES: Record<FaceColor, { light: FaceHue; dark: FaceHue }> = {
  red: { light: { from: 'red' }, dark: { from: 'red' } },
  orange: {
    light: { from: 'red', mix: { share: 45, rest: 'yellow' } },
    dark: { from: 'red', mix: { share: 45, rest: 'yellow' } }
  },
  yellow: { light: { from: 'red', mix: { share: 20, rest: 'yellow' } }, dark: { from: 'yellow' } },
  green: { light: { from: 'green' }, dark: { from: 'green' } },
  cyan: { light: { from: 'cyan' }, dark: { from: 'cyan' } },
  blue: { light: { from: 'blue' }, dark: { from: 'blue' } },
  purple: { light: { from: 'magenta' }, dark: { from: 'magenta' } },
  gray: { light: { from: 'white' }, dark: { from: 'white' } }
}

type Range = readonly [number, number]

// Terminal colours are dark in light themes and near white for grey, so the lightness is set here: ink must read on
// every skin, and white eyes must read on grey.
export const faceTone = (color: FaceColor): { lightness: Range; chroma: Range | null } => {
  if (color === 'gray') return { lightness: [0.7, 0.7], chroma: null }
  return { lightness: [color === 'yellow' ? 0.78 : 0.7, 0.8], chroma: [0.1, 0.15] }
}

type Oklch = { l: number; c: number; h: number }

const toLinear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)

const toGamma = (value: number) => (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055)

const oklchOf = (hex: string): Oklch => {
  const digits = hex.replace('#', '')
  const full = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => toLinear(parseInt(full.slice(at, at + 2), 16) / 255))
  const long = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const medium = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const short = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const across = 1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short
  const down = 0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short
  return {
    l: 0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    c: Math.hypot(across, down),
    h: Math.atan2(down, across)
  }
}

const hexOf = ({ l, c, h }: Oklch) => {
  const [across, down] = [c * Math.cos(h), c * Math.sin(h)]
  const long = (l + 0.3963377774 * across + 0.2158037573 * down) ** 3
  const medium = (l - 0.1055613458 * across - 0.0638541728 * down) ** 3
  const short = (l - 0.0894841775 * across - 1.291485548 * down) ** 3
  const channels = [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short
  ]
  const byte = (value: number) => Math.round(Math.min(Math.max(toGamma(Math.max(value, 0)), 0), 1) * 255)
  return `#${channels.map((value) => byte(value).toString(16).padStart(2, '0')).join('')}`
}

const mixed = (a: Oklch, b: Oklch, share: number): Oklch => {
  const turn = 2 * Math.PI
  const between = (((b.h - a.h) % turn) + turn + Math.PI) % turn
  const at = 1 - share / 100
  return { l: a.l + (b.l - a.l) * at, c: a.c + (b.c - a.c) * at, h: a.h + (between - Math.PI) * at }
}

const within = (value: number, [min, max]: Range) => Math.min(Math.max(value, min), max)

// Every colour a hex string of 3 or 6 digits; `ansi` are the theme's normal terminal colours.
export type FaceTheme = {
  scheme: 'light' | 'dark'
  background: string
  foreground: string
  ansi: Readonly<Record<FaceAnsi, string>>
}

// What the desktop's CSS works out from FACE_HUES and faceTone, for a client that cannot mix colours.
export const faceColors = ({ scheme, background, foreground, ansi }: FaceTheme, color: FaceColor) => {
  const { from, mix } = FACE_HUES[color][scheme]
  const hue = mix ? mixed(oklchOf(ansi[from]), oklchOf(ansi[mix.rest]), mix.share) : oklchOf(ansi[from])
  const { lightness, chroma } = faceTone(color)
  const skin = hexOf({ l: within(hue.l, lightness), c: chroma ? within(hue.c, chroma) : hue.c, h: hue.h })
  const [ink, paper] = scheme === 'light' ? [foreground, background] : [background, foreground]
  return { skin, ink, paper } satisfies Record<FacePaint, string>
}
