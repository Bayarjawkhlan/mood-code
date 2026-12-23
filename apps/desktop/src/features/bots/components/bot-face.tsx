import type { CSSProperties, ReactNode } from 'react'
import type { FaceCharacter, FaceColor } from '@/lib/ipc'
import { cn } from '@/lib/utils'

const HUES = {
  red: 'var(--ansi-red)',
  orange: 'color-mix(in oklab, var(--ansi-red) 45%, var(--ansi-yellow))',
  yellow: 'var(--ansi-yellow)',
  green: 'var(--ansi-green)',
  cyan: 'var(--ansi-cyan)',
  blue: 'var(--ansi-blue)',
  purple: 'var(--ansi-magenta)',
  gray: 'var(--ansi-white)'
} as const satisfies Record<FaceColor, string>

// Light themes have dark terminal colours, so the skin is mixed towards the page and the ink stays dark in both.
const faceStyle = (color: FaceColor) =>
  ({
    '--skin': `light-dark(color-mix(in oklab, ${HUES[color]} 52%, var(--background)), ${HUES[color]})`,
    '--ink': 'light-dark(var(--foreground), var(--background))',
    '--paper': 'light-dark(var(--background), var(--foreground))'
  }) as CSSProperties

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
      <Body d='M16 1.6l3.6 3 4.6-.6 1.5 4.4 4.3 1.9-1 4.6 2 4.2-3.8 2.8-.6 4.7-4.7.3-3 3.5-4-2.4-4.4 1.6-2.7-3.8-4.6-1 .2-4.7L.8 16.5l2.8-3.7-.7-4.7 4.5-1.5 2-4.3 4.5 1z' />
      <Line d='M8.4 13.4q2.2-3 4.4 0M19.2 13.4q2.2-3 4.4 0' />
      <Ink d='M9.3 17.3h13.4a6.7 6.7 0 0 1-13.4 0z' />
    </>
  ),
  sleepy: (
    <>
      <Body d='M8.5 28a7 7 0 0 1-2-13.7A9.8 9.8 0 0 1 24.5 11.6 8.3 8.3 0 0 1 23.5 28z' />
      <Line d='M8.3 18h4.6M18 18h4.6' />
      <Dot x={15.5} y={23.2} r={2} />
      <Line d='M24.3 2.8h4.2l-4.2 4.6h4.2' width={1.9} />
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
      <Body d='M3 28V17.5a13 13 0 0 1 26 0V28z' />
      <Dot x={13} y={17} r={2.1} />
      <Dot x={23} y={17} r={2.1} />
      <Line d='M7.3 21.3h2.4M26 21.3h.6' width={2} />
      <Line d='M2 28.5h28' width={2.6} />
      <Ink d='M7 28.5v-2.3a2 2 0 0 1 4 0v2.3zM20.5 28.5v-2.3a2 2 0 0 1 4 0v2.3z' />
    </>
  ),
  sly: (
    <>
      <Body d='M3.5 3l8.3 5.2h8.4L28.5 3v14.5C28.5 25 22 29.5 16 30 10 29.5 3.5 25 3.5 17.5z' />
      <Ink d='M7 14.2h7a3.5 3.5 0 0 1-7 0zM18 14.2h7a3.5 3.5 0 0 1-7 0z' />
      <Line d='M12.5 23.2q4.5 1.8 8-1.8' />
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
      <Body d='M16 2.5c9 0 13 4.5 13 13.5s-4 13.5-13 13.5S3 25 3 16 7 2.5 16 2.5z' />
      <Ink d='M3.2 11h25.6v2.2h-1.3l-.6 3.3a3.5 3.5 0 0 1-3.5 2.9h-1.9a3.5 3.5 0 0 1-3.4-2.8l-.7-3.4h-2.8l-.7 3.4a3.5 3.5 0 0 1-3.4 2.8H8.6a3.5 3.5 0 0 1-3.5-2.9l-.6-3.3H3.2z' />
      <Line d='M14 24.6q4 1 6.6-1.9' />
    </>
  ),
  dreamy: (
    <>
      <Body d='M4 15a12 12 0 0 1 24 0v14.5l-4-2.7-4 2.7-4-2.7-4 2.7-4-2.7-4 2.7z' />
      <Eye x={11} y={14} r={3.9} look={[0.9, -1.7]} />
      <Eye x={21} y={14} r={3.9} look={[0.9, -1.7]} />
      <Line d='M13.7 21.3q2.3 1.9 4.6 0' />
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
