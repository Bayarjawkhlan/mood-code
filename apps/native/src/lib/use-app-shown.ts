import { useEffect, useState } from 'react'

import { AppState } from 'react-native'

// `inactive` is a passing cover, such as Control Center or Face ID, and the app stays on screen behind it.
export function useAppShown() {
  const [shown, setShown] = useState(AppState.currentState !== 'background')
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setShown(state !== 'background'))
    return () => subscription.remove()
  }, [])
  return shown
}
