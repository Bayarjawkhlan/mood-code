import { useEffect, useState } from 'react'

import { Keyboard } from 'react-native'

export function useKeyboardVisible() {
  const [visible, setVisible] = useState(Keyboard.isVisible())
  useEffect(() => {
    const ios = process.env.EXPO_OS === 'ios'
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true))
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return visible
}
