import { useEffect } from 'react'

import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming
} from 'react-native-reanimated'

import { Icon } from '@/components/icon'

export function Spinner({ color, size = 15 }: { color: string; size?: number }) {
  const rotation = useSharedValue(0)
  useEffect(() => {
    rotation.value = withRepeat(withTiming(360, { duration: 2400, easing: Easing.linear }), -1)
    return () => cancelAnimation(rotation)
  }, [rotation])
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }))
  return (
    <Animated.View style={style}>
      <Icon name='working' size={size} color={color} weight='semibold' />
    </Animated.View>
  )
}
