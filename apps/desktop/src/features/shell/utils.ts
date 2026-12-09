import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useRouterState } from '@tanstack/react-router'
import type { useNavigate } from '@tanstack/react-router'
import { useHasTabs } from '@/features/editor/store'
import { ipc } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { FULLSCREEN_SETTLE_MS, PAGES, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from './constants'
import { fullPageOfPath } from './pages'
import { useLayout } from './store'
import type { PageId, ToggleSpot } from './types'

const isMacOS = () => navigator.userAgent.includes('Mac')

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

export const useCurrentPage = (): PageId => {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const workspacePage = useLayout((state) => state.workspacePage)
  return fullPageOfPath(pathname) ?? workspacePage
}

// macOS draws the traffic lights over the window's top-left corner, wider than the activity bar.
export const useHasTrafficLights = () => {
  const isFullscreen = useLayout((state) => state.isFullscreen)
  return isMacOS() && !isFullscreen
}

let workspaceHref: string | null = null

// Leaving for a full page and coming back lands where the user was: the same thread, sub-thread or draft.
export const rememberWorkspaceHref = (href: string) => {
  workspaceHref = href
}

type OpenPageOptions = { toggleSidebar?: boolean }

// The browser history drives the router, so the address bar's path is the current route outside React too.
export const openPage = (pageId: PageId, navigate: ReturnType<typeof useNavigate>, options: OpenPageOptions = {}) => {
  if (isIdeWindow) {
    ipc
      .windowShowPage(pageId)
      .catch((error: unknown) => console.error('Could not show the page in the main window', error))
    return
  }
  const fullPage = fullPageOfPath(window.location.pathname)
  const page = PAGES.find((item) => item.id === pageId)
  if (!page) return
  if (page.path !== null) {
    if (window.location.pathname !== page.path) void navigate({ to: page.path })
    return
  }
  const layout = useLayout.getState()
  if (fullPage === null && layout.workspacePage === page.id) {
    if (options.toggleSidebar) layout.toggleSidebar()
    else if (!layout.sidebarOpen) layout.toggleSidebar()
    return
  }
  layout.setWorkspacePage(page.id)
  if (fullPage !== null) void navigate({ href: workspaceHref ?? '/' })
}

// The main window's panel toggles sit at whatever is at its top right.
export const useToggleSpot = (): ToggleSpot => {
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const hasTabs = useHasTabs()

  if (rightSidebarOpen) return 'rightSidebar'
  if (hasTabs) return 'editor'
  return terminalOpen ? 'bottomPanel' : 'topStrip'
}

export const watchPageRequests = (navigate: ReturnType<typeof useNavigate>) => {
  const stop = ipc.onOpenPage((pageId) => {
    const page = PAGES.find((item) => item.id === pageId)
    if (page) openPage(page.id, navigate)
  })
  return () => void stop.then((unlisten) => unlisten())
}
