import { memo } from 'react'

import { Image, StyleSheet, View } from 'react-native'

import type { BotFaceView, BotRing } from '@mood-code/protocol'
import { FACE_DRAWINGS, FACE_SIZE, type FaceShape, faceColors } from '@mood-code/protocol/faces'
import Svg, { Circle, Ellipse, Path } from 'react-native-svg'

import { StatusRing } from '@/components/status-ring'
import { useBots } from '@/stores/bots'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Colors = ReturnType<typeof faceColors>

function Shape({ shape, colors }: { shape: FaceShape; colors: Colors }) {
  switch (shape.kind) {
    case 'path':
      return <Path d={shape.d} fill={colors[shape.fill]} />
    case 'line':
      return (
        <Path
          d={shape.d}
          fill='none'
          stroke={colors[shape.stroke]}
          strokeWidth={shape.width}
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      )
    case 'circle':
      return (
        <Circle
          cx={shape.cx}
          cy={shape.cy}
          r={shape.r}
          fill={colors[shape.fill]}
          stroke={shape.stroke ? colors[shape.stroke] : undefined}
          strokeWidth={shape.width}
        />
      )
    case 'ellipse':
      return (
        <Ellipse
          cx={shape.cx}
          cy={shape.cy}
          rx={shape.rx}
          ry={shape.ry}
          fill={colors[shape.fill]}
          opacity={shape.opacity}
        />
      )
  }
}

function PictureFace({ pictureId, size }: { pictureId: string; size: number }) {
  const theme = useTheme()
  const uri = useBots((state) => state.pictures[pictureId])
  return (
    <View
      style={{ width: size, height: size, borderRadius: RADIUS, overflow: 'hidden', backgroundColor: theme.selected }}
    >
      {uri ? <Image source={{ uri }} style={{ width: size, height: size }} accessible={false} /> : null}
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: RADIUS,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.scheme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)'
          }
        ]}
      />
    </View>
  )
}

export const BotFace = memo(function BotFace({ face, size }: { face: BotFaceView; size: number }) {
  const { scheme, background, terminal } = useTheme()
  if (face.type === 'picture') return <PictureFace pictureId={face.pictureId} size={size} />
  const colors = faceColors({ scheme, background, foreground: terminal.foreground, ansi: terminal }, face.color)
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${FACE_SIZE} ${FACE_SIZE}`}>
      {FACE_DRAWINGS[face.character].map((shape, index) => (
        <Shape key={index} shape={shape} colors={colors} />
      ))}
    </Svg>
  )
})

const RING = 11
const RIM = 2

type AvatarProps = { face: BotFaceView; ring: BotRing; size: number; surface: string }

// `surface` is the colour behind the face, which cuts the ring out of it.
export function BotAvatar({ face, ring, size, surface }: AvatarProps) {
  return (
    <View style={{ width: size, height: size }}>
      <BotFace face={face} size={size} />
      <View
        style={{
          position: 'absolute',
          right: -RIM - 1,
          bottom: -RIM - 1,
          padding: RIM,
          borderRadius: RING,
          backgroundColor: surface
        }}
      >
        <StatusRing state={ring} size={RING} decorative />
      </View>
    </View>
  )
}
