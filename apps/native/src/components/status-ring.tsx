import { useEffect } from 'react'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming
} from 'react-native-reanimated'
import Svg, { Circle, Path } from 'react-native-svg'

import { type Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

export type RingState = 'idle' | 'working' | 'needsYou' | 'doneUnread' | 'failed' | 'snoozed' | 'subThread' | 'read'

export const RING_LABELS: Record<RingState, MessageDescriptor> = {
  idle: msg`Idle`,
  working: msg`Working`,
  needsYou: msg`Needs you`,
  doneUnread: msg`Done, unread`,
  failed: msg`Failed`,
  snoozed: msg`Snoozed`,
  subThread: msg`Sub-thread`,
  read: msg`Read`
}

const colorOf = (theme: Palette, state: RingState) => {
  switch (state) {
    case 'working':
    case 'subThread':
      return theme.signal
    case 'needsYou':
      return theme.warn
    case 'failed':
      return theme.bad
    case 'snoozed':
    case 'read':
      return theme.textSecondary
    case 'idle':
    case 'doneUnread':
      return theme.text
  }
}

const ring = { cx: 8, cy: 8, r: 5.5, fill: 'none', strokeWidth: 1.5 } as const

function Glyph({ state, color }: { state: RingState; color: string }) {
  switch (state) {
    case 'idle':
    case 'read':
      return <Circle {...ring} stroke={color} />
    case 'working':
      return (
        <>
          <Circle {...ring} stroke={color} opacity={0.3} />
          <Path d='M8 2.5a5.5 5.5 0 0 1 5.5 5.5' fill='none' stroke={color} strokeWidth={1.5} strokeLinecap='round' />
        </>
      )
    case 'needsYou':
      return (
        <>
          <Circle {...ring} stroke={color} />
          <Circle cx={8} cy={8} r={2.25} fill={color} />
        </>
      )
    case 'doneUnread':
      return <Circle cx={8} cy={8} r={6.25} fill={color} />
    case 'failed':
      return (
        <>
          <Circle {...ring} stroke={color} />
          <Path d='M4.4 11.6 11.6 4.4' stroke={color} strokeWidth={1.5} />
        </>
      )
    case 'snoozed':
      return <Circle {...ring} stroke={color} strokeDasharray='2.3 2.02' />
    case 'subThread':
      return (
        <>
          <Circle cx={5.75} cy={8} r={4} fill='none' stroke={color} strokeWidth={1.4} />
          <Circle cx={10.25} cy={8} r={4} fill='none' stroke={color} strokeWidth={1.4} />
        </>
      )
  }
}

type Props = { state: RingState; size?: number; decorative?: boolean }

export function StatusRing({ state, size = 16, decorative }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const reduceMotion = useReducedMotion()
  const rotation = useSharedValue(0)
  const spinning = state === 'working' && !reduceMotion
  useEffect(() => {
    if (!spinning) return
    rotation.set(withRepeat(withTiming(360, { duration: 1000, easing: Easing.linear }), -1))
    return () => {
      cancelAnimation(rotation)
      rotation.set(0)
    }
  }, [spinning, rotation])
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.get()}deg` }] }))
  return (
    <Animated.View
      accessible={!decorative}
      accessibilityRole={decorative ? undefined : 'image'}
      accessibilityLabel={decorative ? undefined : t(RING_LABELS[state])}
      importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
      style={[{ width: size, height: size }, style]}
    >
      <Svg width={size} height={size} viewBox='0 0 16 16'>
        <Glyph state={state} color={colorOf(theme, state)} />
      </Svg>
    </Animated.View>
  )
}
