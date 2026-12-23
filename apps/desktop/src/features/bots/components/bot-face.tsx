import type { CSSProperties, ReactNode } from 'react'
import type { FaceCharacter, FaceColor } from '@/lib/ipc'
import { cn } from '@/lib/utils'

const HUES = {
  red: 'var(--ansi-red)',
  orange: 'color-mix(in oklch, var(--ansi-red) 45%, var(--ansi-yellow))',
  yellow: 'light-dark(color-mix(in oklch, var(--ansi-red) 20%, var(--ansi-yellow)), var(--ansi-yellow))',
  green: 'var(--ansi-green)',
  cyan: 'var(--ansi-cyan)',
  blue: 'var(--ansi-blue)',
  purple: 'var(--ansi-magenta)',
  gray: 'var(--ansi-white)'
} as const satisfies Record<FaceColor, string>

// Terminal colours are dark in light themes and near white for grey, so the lightness is set here: ink must read on
// every skin, and white eyes must read on grey.
const faceStyle = (color: FaceColor) => {
  const tone = color === 'gray' ? '0.7 c' : `clamp(${color === 'yellow' ? 0.78 : 0.7}, l, 0.8) clamp(0.1, c, 0.15)`
  return {
    '--skin': `oklch(from ${HUES[color]} ${tone} h)`,
    '--ink': 'light-dark(var(--foreground), var(--background))',
    '--paper': 'light-dark(var(--background), var(--foreground))'
  } as CSSProperties
}

const Body = ({ d }: { d: string }) => <path d={d} className='fill-(--skin)' />

const Line = ({ d, width = 2.4 }: { d: string; width?: number }) => (
  <path d={d} fill='none' strokeWidth={width} strokeLinecap='round' strokeLinejoin='round' className='stroke-(--ink)' />
)

const Ink = ({ d }: { d: string }) => <path d={d} className='fill-(--ink)' />

const Dot = ({ x, y, r = 1.9 }: { x: number; y: number; r?: number }) => (
  <circle cx={x} cy={y} r={r} className='fill-(--ink)' />
)

const Eye = ({ x, y, r, look = [0, 0] }: { x: number; y: number; r: number; look?: readonly [number, number] }) => (
  <>
    <circle cx={x} cy={y} r={r} className='fill-(--paper)' />
    <circle cx={x + look[0]} cy={y + look[1]} r={r * 0.52} className='fill-(--ink)' />
  </>
)

const ROUND = 'M16 2.5a13.5 13.5 0 1 1 0 27a13.5 13.5 0 0 1 0-27z'

const DRAWINGS: Record<FaceCharacter, ReactNode> = {
  calm: (
    <>
      <Body d={ROUND} />
      <Line d='M7.6 14.5q2.6 2.8 5.2 0M19.2 14.5q2.6 2.8 5.2 0M12.6 21.2q3.4 2.6 6.8 0' />
    </>
  ),
  cheery: (
    <>
      <Body d='M16.0 3.4A4.2 4.2 0 0 1 23.4 5.8A4.2 4.2 0 0 1 28.0 12.1A4.2 4.2 0 0 1 28.0 19.9A4.2 4.2 0 0 1 23.4 26.2A4.2 4.2 0 0 1 16.0 28.6A4.2 4.2 0 0 1 8.6 26.2A4.2 4.2 0 0 1 4.0 19.9A4.2 4.2 0 0 1 4.0 12.1A4.2 4.2 0 0 1 8.6 5.8A4.2 4.2 0 0 1 16.0 3.4z' />
      <Line d='M8.4 13.4q2.2-3 4.4 0M19.2 13.4q2.2-3 4.4 0' />
      <Ink d='M9.3 17.3h13.4a6.7 6.7 0 0 1-13.4 0z' />
    </>
  ),
  sleepy: (
    <>
      <Body d='M8.5 28.5a7 7 0 0 1-2-13.7A9.8 9.8 0 0 1 24.5 12.1a8.3 8.3 0 0 1-1 16.4z' />
      <Line d='M8.3 18.5h4.6M18 18.5h4.6' />
      <Dot x={15.5} y={23.7} r={2} />
      <path
        d='M24.5 2.5h4.5l-4.5 5h4.5'
        fill='none'
        strokeWidth='2'
        strokeLinecap='round'
        strokeLinejoin='round'
        className='stroke-(--skin)'
      />
    </>
  ),
  curious: (
    <>
      <Body d={ROUND} />
      <Eye x={11} y={15} r={5.2} look={[1, -0.8]} />
      <Eye x={22} y={16} r={3.3} look={[0.6, -0.5]} />
      <Line d='M19.6 10.2q2.6-2 4.8.2' width={2.2} />
      <Line d='M14.5 24h4.5' />
    </>
  ),
  grumpy: (
    <>
      <Body d='M7.5 4h17A4.5 4.5 0 0 1 29 8.5v15a4.5 4.5 0 0 1-4.5 4.5h-17A4.5 4.5 0 0 1 3 23.5v-15A4.5 4.5 0 0 1 7.5 4z' />
      <Line d='M7.3 11l6 2.9M24.7 11l-6 2.9' width={2.8} />
      <Dot x={11} y={16.8} />
      <Dot x={21} y={16.8} />
      <Line d='M11.5 23.8q4.5-3.6 9 0' />
    </>
  ),
  startled: (
    <>
      <Body d='M13.2 5.4L12.5 1l3.5 2.8L19.5 1l-.7 4.4C25 7 28 13 28 18.5 28 25 23 30 16 30S4 25 4 18.5C4 13 7 7 13.2 5.4z' />
      <Eye x={10.7} y={15.5} r={4.2} />
      <Eye x={21.3} y={15.5} r={4.2} />
      <Ink d='M16 21.4a2.5 2.9 0 1 1 0 5.8a2.5 2.9 0 0 1 0-5.8z' />
    </>
  ),
  focused: (
    <>
      <Body d='M16 2l12.2 7v14L16 30 3.8 23V9z' />
      <circle cx='10.3' cy='15' r='4.6' strokeWidth='2.2' className='fill-(--paper) stroke-(--ink)' />
      <circle cx='21.7' cy='15' r='4.6' strokeWidth='2.2' className='fill-(--paper) stroke-(--ink)' />
      <Line d='M14.9 14.4q1.1-.8 2.2 0' width={2.2} />
      <Dot x={11.3} y={15.4} r={1.7} />
      <Dot x={20.7} y={15.4} r={1.7} />
      <Line d='M13.2 23.8h5.6' />
    </>
  ),
  shy: (
    <>
      <Body d='M16 3c7.5 0 12.5 5.2 12.5 13.5 0 9-4.5 12.5-12.5 12.5S3.5 25.5 3.5 16.5C3.5 8.2 8.5 3 16 3z' />
      <g className='fill-(--ink) opacity-25'>
        <ellipse cx='7.8' cy='20.2' rx='2.8' ry='2' />
        <ellipse cx='20.6' cy='20.2' rx='3.2' ry='2' />
      </g>
      <Dot x={8.6} y={15} r={2.2} />
      <Dot x={17.6} y={15} r={2.2} />
      <Line d='M11.9 21.6q1.5 1.5 3 0' width={2.2} />
    </>
  ),
  sly: (
    <>
      <Body d='M2.5 2.5l9.2 6.3h8.6l9.2-6.3v11c0 3.6-1.4 6.3-4 8.7L16 30.5l-9.5-8.3c-2.6-2.4-4-5.1-4-8.7z' />
      <Ink d='M7 13.2h7a3.5 3.5 0 0 1-7 0zM18 13.2h7a3.5 3.5 0 0 1-7 0z' />
      <Line d='M12.5 21.8q4 1.9 7.5-1.8' />
    </>
  ),
  proud: (
    <>
      <Body d='M3 7l7 5 6-8.5L22 12l7-5v17.5a4.5 4.5 0 0 1-4.5 4.5h-17A4.5 4.5 0 0 1 3 24.5z' />
      <Line d='M7.8 18q2.3-3 4.6 0M19.6 18q2.3-3 4.6 0' />
      <Line d='M11 23.2q5 3.2 10 0' />
    </>
  ),
  frazzled: (
    <>
      <Body d='M16 .8l3 5.8 5.4-3.4-.5 6.3 6.5.2-3.6 5.3 5 4-6 2 1.7 6.2-6.2-1.4L18.5 31 15 26.3 9.8 30l-.6-6.2-6.3.5 2.7-5.7L.6 14.6l6-1.9L4.5 6.8l6.2 1z' />
      <Eye x={11.5} y={14.8} r={3.7} />
      <Eye x={20.8} y={14.8} r={2.7} />
      <Line d='M10.5 21.8l2.7-1.7 2.8 2.3 2.8-2.3 2.7 1.7' width={2.2} />
    </>
  ),
  cool: (
    <>
      <Body d='M16 2.5c9 0 13.3 4.5 13.3 13.5S25 29.5 16 29.5 2.7 25 2.7 16 7 2.5 16 2.5z' />
      <Ink d='M5 11h22v2l-.8 3.4a3.5 3.5 0 0 1-3.4 2.8h-1.5a3.5 3.5 0 0 1-3.4-2.7L17.3 14h-2.6l-.6 2.5a3.5 3.5 0 0 1-3.4 2.7H9.2a3.5 3.5 0 0 1-3.4-2.8L5 13z' />
      <Line d='M14 24.6q4 1 6.6-1.9' />
    </>
  ),
  dreamy: (
    <>
      <Body d='M19.5 1C19 6 28.5 9.5 28.5 18.5 28.5 25.5 23 30 16 30S3.5 25.5 3.5 18.5C3.5 9.5 14.5 9 19.5 1z' />
      <Eye x={10.8} y={17} r={3.9} look={[0.9, -1.7]} />
      <Eye x={20.8} y={17} r={3.9} look={[0.9, -1.7]} />
      <Line d='M13.5 24.2q2.3 1.9 4.6 0' />
    </>
  ),
  chatty: (
    <>
      <Body d='M7.5 3h17A4.5 4.5 0 0 1 29 7.5v13a4.5 4.5 0 0 1-4.5 4.5H15l-7.5 6v-6A4.5 4.5 0 0 1 3 20.5v-13A4.5 4.5 0 0 1 7.5 3z' />
      <Dot x={10.5} y={10.8} r={2.1} />
      <Dot x={21.5} y={10.8} r={2.1} />
      <Ink d='M16 14.6c3.3 0 5.2 1 5.2 3s-2 4.2-5.2 4.2-5.2-2.2-5.2-4.2 1.9-3 5.2-3z' />
    </>
  ),
  picky: (
    <>
      <Body d='M4 2.5L11 7.5a16 16 0 0 1 10 0l7-5 .8 14.5c0 7.5-5.8 12.5-12.8 12.5S3.2 24.5 3.2 17z' />
      <Line d='M7.5 14.8h5.4M19.1 14.8h5.4' width={2.6} />
      <Dot x={11.3} y={16.5} r={1.7} />
      <Dot x={22.9} y={16.5} r={1.7} />
      <Line d='M12.2 22.8q1.9 2 3.8-.4 1.9 2.4 3.8.4' width={2.2} />
    </>
  ),
  winky: (
    <>
      <Body d='M15 7.5C14.6 4 11.5 2 8 2.3 8.5 5 10.3 7 12.6 7.8 7 9.3 3.5 13.5 3.5 18.8 3.5 25.5 9 30 16 30s12.5-4.5 12.5-11.2S23 7.5 15 7.5z' />
      <Dot x={11} y={16.5} r={2.2} />
      <Line d='M18.7 16.8l5.3-1.5M18.9 17l5 1.3' width={2.2} />
      <Line d='M11 22.2q5 2.6 10 0' />
      <Ink d='M16.5 23.5h4v1.8a2 2 0 0 1-4 0z' />
    </>
  )
}

type BotFaceProps = { character: FaceCharacter; color: FaceColor; className?: string }

export const BotFace = ({ character, color, className }: BotFaceProps) => (
  <svg aria-hidden viewBox='0 0 32 32' style={faceStyle(color)} className={cn('shrink-0', className)}>
    {DRAWINGS[character]}
  </svg>
)
