import { useRouter, useRouterState } from '@tanstack/react-router'
import { getCurrentWebview } from '@tauri-apps/api/webview'

import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from './constants'

export const useHistoryNav = () => {
  const router = useRouter()
  const index = useRouterState({ select: (state) => state.location.state.__TSR_index })

  // The web view starts with a fresh history, so entries past the current index are exactly the forward stack.
  const canGoForward = index < window.history.length - 1

  return {
    canGoBack: index > 0,
    canGoForward,
    back: () => router.history.back(),
    forward: () => router.history.forward()
  }
}

export const isMacOS = () => navigator.userAgent.includes('Mac')

// Rounded to whole steps so ten presses of 0.1 land on 2.0, not 1.9999999.
export const steppedZoom = (zoom: number, steps: number) => {
  const next = Math.round((zoom + steps * ZOOM_STEP) / ZOOM_STEP) * ZOOM_STEP
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(next.toFixed(1))))
}

export const applyZoom = (zoom: number) => {
  getCurrentWebview()
    .setZoom(zoom)
    .catch((error: unknown) => console.error('Could not set the zoom level', error))
}
