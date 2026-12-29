import { useState } from 'react'

import { Image, StyleSheet, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import {
  GestureDetector,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture
} from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useHeaderInset } from '@/components/screen-header'
import { Txt } from '@/components/text'
import { formatSize } from '@/lib/size'

const MAX_SCALE = 16
const DOUBLE_TAP_SCALE = 2.5

type Props = { uri: string; name: string; size: number; onFail: () => void }

export function ImageViewer({ uri, name, size, onFail }: Props) {
  const { i18n } = useLingui()
  const insets = useSafeAreaInsets()
  const headerInset = useHeaderInset()
  const [dimensions, setDimensions] = useState('')
  const [pane, setPane] = useState({ width: 0, height: 0 })
  const scale = useSharedValue(1)
  const x = useSharedValue(0)
  const y = useSharedValue(0)

  const zoomBy = (factor: number, focalX: number, focalY: number) => {
    'worklet'
    const next = Math.min(Math.max(scale.get() * factor, 1), MAX_SCALE)
    const by = next / scale.get()
    const [fromX, fromY] = [focalX - pane.width / 2, focalY - pane.height / 2]
    x.set(fromX - (fromX - x.get()) * by)
    y.set(fromY - (fromY - y.get()) * by)
    scale.set(next)
  }

  const settle = () => {
    'worklet'
    const [spareX, spareY] = [((scale.get() - 1) * pane.width) / 2, ((scale.get() - 1) * pane.height) / 2]
    x.set(withTiming(Math.min(Math.max(x.get(), -spareX), spareX)))
    y.set(withTiming(Math.min(Math.max(y.get(), -spareY), spareY)))
  }

  const pinch = usePinchGesture({
    onUpdate: ({ scaleChange, focalX, focalY }) => {
      'worklet'
      zoomBy(scaleChange, focalX, focalY)
    },
    onDeactivate: () => {
      'worklet'
      settle()
    }
  })

  const pan = usePanGesture({
    onUpdate: ({ changeX, changeY }) => {
      'worklet'
      if (scale.get() === 1) return
      x.set(x.get() + changeX)
      y.set(y.get() + changeY)
    },
    onDeactivate: () => {
      'worklet'
      settle()
    }
  })

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (event) => {
      'worklet'
      const isZoomed = scale.get() > 1
      const [fromX, fromY] = [event.x - pane.width / 2, event.y - pane.height / 2]
      scale.set(withTiming(isZoomed ? 1 : DOUBLE_TAP_SCALE))
      x.set(withTiming(isZoomed ? 0 : fromX * (1 - DOUBLE_TAP_SCALE)))
      y.set(withTiming(isZoomed ? 0 : fromY * (1 - DOUBLE_TAP_SCALE)))
    }
  })

  const zoomed = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }]
  }))
  const gesture = useSimultaneousGestures(pinch, pan, doubleTap)

  const total = formatSize(size, i18n.locale)
  return (
    <View style={{ flex: 1, paddingTop: headerInset, paddingBottom: insets.bottom }}>
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          style={{ flex: 1, overflow: 'hidden' }}
          onLayout={({ nativeEvent: { layout } }) => setPane({ width: layout.width, height: layout.height })}
        >
          <Animated.View style={[StyleSheet.absoluteFill, zoomed]}>
            <Image
              accessible
              accessibilityLabel={name}
              source={{ uri }}
              resizeMode='contain'
              style={StyleSheet.absoluteFill}
              onLoad={({ nativeEvent: { source } }) => setDimensions(`${source.width} × ${source.height}`)}
              onError={onFail}
            />
          </Animated.View>
        </View>
      </GestureDetector>
      <Txt variant='caption' tone='secondary' style={{ textAlign: 'center', paddingVertical: 10 }}>
        {dimensions === '' ? total : `${dimensions} · ${total}`}
      </Txt>
    </View>
  )
}
