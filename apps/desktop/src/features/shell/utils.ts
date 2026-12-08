import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { FULLSCREEN_SETTLE_MS, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from './constants'
import { useLayout } from './store'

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

export const watchFullscreen = () => {
  const window = getCurrentWindow()
  let timer: ReturnType<typeof setTimeout> | undefined
  const check = () => {
    window
      .isFullscreen()
      .then((isFullscreen) => useLayout.getState().setFullscreen(isFullscreen))
      .catch((error: unknown) => console.error('Could not read the full screen state', error))
  }
  check()
  // macOS reports leaving full screen only after its animation's last resize, so check again once resizing stops.
  const unlisten = window.onResized(() => {
    check()
    clearTimeout(timer)
    timer = setTimeout(check, FULLSCREEN_SETTLE_MS)
  })
  return () => {
    clearTimeout(timer)
    void unlisten.then((stop) => stop())
  }
}
