import type { CSSProperties } from 'react'
import { FACE_DRAWINGS, FACE_HUES, FACE_SIZE, faceTone } from '@mood-code/protocol/faces'
import type { FaceHue, FacePaint, FaceShape } from '@mood-code/protocol/faces'
import type { FaceCharacter, FaceColor } from '@/lib/ipc'
import { cn } from '@/lib/utils'

const hueCss = ({ from, mix }: FaceHue) =>
  mix ? `color-mix(in oklch, var(--ansi-${from}) ${mix.share}%, var(--ansi-${mix.rest}))` : `var(--ansi-${from})`

const rangeCss = ([min, max]: readonly [number, number], channel: 'l' | 'c') =>
  min === max ? String(min) : `clamp(${min}, ${channel}, ${max})`

const skinCss = (color: FaceColor) => {
  const light = hueCss(FACE_HUES[color].light)
  const dark = hueCss(FACE_HUES[color].dark)
  const { lightness, chroma } = faceTone(color)
  const tone = `${rangeCss(lightness, 'l')} ${chroma ? rangeCss(chroma, 'c') : 'c'}`
  return `oklch(from ${light === dark ? light : `light-dark(${light}, ${dark})`} ${tone} h)`
}

const faceStyle = (color: FaceColor) =>
  ({
    '--skin': skinCss(color),
    '--ink': 'light-dark(var(--foreground), var(--background))',
    '--paper': 'light-dark(var(--background), var(--foreground))'
  }) as CSSProperties

const FILLS = {
  skin: 'fill-(--skin)',
  ink: 'fill-(--ink)',
  paper: 'fill-(--paper)'
} as const satisfies Record<FacePaint, string>

const STROKES = {
  skin: 'stroke-(--skin)',
  ink: 'stroke-(--ink)',
  paper: 'stroke-(--paper)'
} as const satisfies Record<FacePaint, string>

const Shape = ({ shape }: { shape: FaceShape }) => {
  switch (shape.kind) {
    case 'path':
      return <path d={shape.d} className={FILLS[shape.fill]} />
    case 'line':
      return (
        <path
          d={shape.d}
          fill='none'
          strokeWidth={shape.width}
          strokeLinecap='round'
          strokeLinejoin='round'
          className={STROKES[shape.stroke]}
        />
      )
    case 'circle': {
      const { cx, cy, r, fill, stroke, width } = shape
      return <circle cx={cx} cy={cy} r={r} strokeWidth={width} className={cn(FILLS[fill], stroke && STROKES[stroke])} />
    }
    case 'ellipse': {
      const { cx, cy, rx, ry, fill, opacity } = shape
      return <ellipse cx={cx} cy={cy} rx={rx} ry={ry} opacity={opacity} className={FILLS[fill]} />
    }
  }
}

type BotFaceProps = { character: FaceCharacter; color: FaceColor; className?: string }

export const BotFace = ({ character, color, className }: BotFaceProps) => (
  <svg
    aria-hidden
    viewBox={`0 0 ${FACE_SIZE} ${FACE_SIZE}`}
    style={faceStyle(color)}
    className={cn('shrink-0', className)}
  >
    {FACE_DRAWINGS[character].map((shape, index) => (
      <Shape key={index} shape={shape} />
    ))}
  </svg>
)
