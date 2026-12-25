import { type ReactNode, useState } from 'react'

import { Image, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { SimulatorInput, SimulatorView } from '@mood-code/protocol'
import { GestureDetector, usePanGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler'

import {
  type Frame,
  type Point,
  type Size,
  cornerOf,
  frameOf,
  pointOf,
  swipeOn,
  tapOn
} from '@/features/simulators/geometry'
import type { SentInput } from '@/features/simulators/inputs'
import type { Picture } from '@/features/simulators/watch'
import { HAIRLINE } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const FINGER = 38
const TRAIL = 6
const SWIPE_FROM = 12
const LONGEST_TAP_MS = 5000

type MarkProps = { sent: SentInput; frame: Frame }

function FingerMark({ sent, frame }: MarkProps) {
  const theme = useTheme()
  const { input, startedAt } = sent
  if (input.type !== 'tap' && input.type !== 'swipe') return null
  const opacity = startedAt === null ? 0.45 : 1
  const at = pointOf(frame, input.type === 'tap' ? input : { x: input.toX, y: input.toY })
  const from = input.type === 'swipe' ? pointOf(frame, { x: input.fromX, y: input.fromY }) : at
  const length = Math.hypot(at.x - from.x, at.y - from.y)
  const angle = Math.atan2(at.y - from.y, at.x - from.x)
  return (
    <View pointerEvents='none' style={{ position: 'absolute', left: 0, top: 0, opacity }}>
      {length > 0 ? (
        <View
          style={{
            position: 'absolute',
            left: (from.x + at.x - length) / 2,
            top: (from.y + at.y - TRAIL) / 2,
            width: length,
            height: TRAIL,
            borderRadius: TRAIL / 2,
            backgroundColor: theme.tint,
            opacity: 0.7,
            transform: [{ rotate: `${angle}rad` }]
          }}
        />
      ) : null}
      <View
        style={{
          position: 'absolute',
          left: at.x - FINGER / 2,
          top: at.y - FINGER / 2,
          width: FINGER,
          height: FINGER,
          borderRadius: FINGER / 2,
          borderWidth: 3,
          borderColor: theme.tint,
          boxShadow: '0 0 0 1.5px rgba(255, 255, 255, 0.85)'
        }}
      />
    </View>
  )
}

type Props = {
  device: SimulatorView
  picture: Picture
  zoom: number
  dimmed: boolean
  canTouch: boolean
  queue: readonly SentInput[]
  onInput: (input: SimulatorInput) => void
  children?: ReactNode
}

export function DeviceView({ device, picture, zoom, dimmed, canTouch, queue, onInput, children }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [space, setSpace] = useState<Size | null>(null)
  const [moved, setMoved] = useState<Point>({ x: 0, y: 0 })
  const [grabbed, setGrabbed] = useState<Point | null>(null)

  const frame = space && frameOf(space, picture, zoom, moved)
  const corner = frame ? cornerOf(device.kind, device.platform, frame) : 0
  const { name } = device

  const tap = useTapGesture({
    enabled: canTouch,
    disableReanimated: true,
    maxDistance: SWIPE_FROM,
    maxDuration: LONGEST_TAP_MS,
    onActivate: ({ x, y }) => {
      const place = frame && tapOn(frame, { x, y })
      if (place) onInput({ type: 'tap', ...place })
    }
  })

  const swipe = usePanGesture({
    enabled: canTouch,
    disableReanimated: true,
    minDistance: SWIPE_FROM,
    maxPointers: 1,
    onDeactivate: ({ x, y, translationX, translationY, canceled }) => {
      if (canceled) return
      const places = frame && swipeOn(frame, { x: x - translationX, y: y - translationY }, { x, y })
      if (!places) return
      const { from, to } = places
      onInput({ type: 'swipe', fromX: from.x, fromY: from.y, toX: to.x, toY: to.y })
    }
  })

  const move = usePanGesture({
    enabled: zoom > 1,
    disableReanimated: true,
    minPointers: 2,
    onActivate: () => frame && space && setGrabbed(centreOf(frame, space)),
    onUpdate: ({ translationX, translationY }) => {
      if (grabbed) setMoved({ x: grabbed.x + translationX, y: grabbed.y + translationY })
    }
  })

  return (
    <GestureDetector gesture={useSimultaneousGestures(tap, swipe, move)}>
      <View
        collapsable={false}
        onLayout={({ nativeEvent: { layout } }) => setSpace({ width: layout.width, height: layout.height })}
        style={{ flex: 1, overflow: 'hidden' }}
      >
        {frame ? (
          <>
            <View
              style={{
                position: 'absolute',
                left: frame.x,
                top: frame.y,
                width: frame.width,
                height: frame.height,
                borderRadius: corner,
                borderCurve: 'continuous',
                overflow: 'hidden',
                backgroundColor: '#000000',
                borderWidth: HAIRLINE,
                borderColor: theme.line2
              }}
            >
              <Image
                source={{ uri: picture.uri }}
                fadeDuration={0}
                resizeMode='stretch'
                accessible
                accessibilityLabel={t`Screen of ${name}`}
                style={{ width: '100%', height: '100%', opacity: dimmed ? 0.35 : 1 }}
              />
            </View>
            {queue.map((sent) => (
              <FingerMark key={sent.id} sent={sent} frame={frame} />
            ))}
          </>
        ) : null}
        {children}
      </View>
    </GestureDetector>
  )
}

// How far the picture really is from the middle, which is less than was asked for at its edges.
function centreOf(frame: Frame, space: Size): Point {
  return { x: frame.x - (space.width - frame.width) / 2, y: frame.y - (space.height - frame.height) / 2 }
}
