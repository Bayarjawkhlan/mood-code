import { useEffect } from 'react'

import { Keyboard } from 'react-native'

import { Easing, useSharedValue, withTiming } from 'react-native-reanimated'

const KEYBOARD_EASING = Easing.bezier(0.17, 0.59, 0.4, 0.77)

// iOS only: a large-detent form sheet keeps its height, so content lifts by the keyboard's own height. Android resizes.
export function useKeyboardHeight() {
  const height = useSharedValue(
    process.env.EXPO_OS === 'ios' && Keyboard.isVisible() ? (Keyboard.metrics()?.height ?? 0) : 0
  )
  useEffect(() => {
    if (process.env.EXPO_OS !== 'ios') return
    const move = (to: number, duration: number) =>
      height.set(withTiming(to, { duration: duration > 0 ? duration : 250, easing: KEYBOARD_EASING }))
    const show = Keyboard.addListener('keyboardWillShow', (event) => move(event.endCoordinates.height, event.duration))
    const hide = Keyboard.addListener('keyboardWillHide', (event) => move(0, event.duration))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [height])
  return height
}
