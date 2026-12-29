import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useRouterState } from '@tanstack/react-router'
import type { useNavigate } from '@tanstack/react-router'
import { useBots } from '@/features/bots/store'
import { SETUP_PAGE } from '@/features/setup/constants'
import { isSetupPath, openSetup } from '@/features/setup/open'
import { TOUR_PAGE } from '@/features/tour/constants'
import { openTour } from '@/features/tour/open'
import { ipc } from '@/lib/ipc'
import { isMacOS } from '@/lib/utils'
import { isIdeWindow } from '@/lib/window'
import { FULLSCREEN_SETTLE_MS, PAGES, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from './constants'
import { fullPageOfPath } from './pages'
import { useLayout } from './store'
import type { PageId } from './types'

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

export const useCurrentPage = (): PageId =>
  useRouterState({ select: (state) => fullPageOfPath(state.location.pathname) ?? 'workspace' })

// macOS draws the traffic lights over the title row's left end.
export const useHasTrafficLights = () => {
  const isFullscreen = useLayout((state) => state.isFullscreen)
  return isMacOS() && !isFullscreen
}

let workspaceHref: string | null = null

// Leaving for a full page and coming back lands where the user was: the same thread or sub-thread.
export const rememberWorkspaceHref = (href: string) => {
  workspaceHref = href
}

type Navigate = ReturnType<typeof useNavigate>

let pageNavigate: Navigate | null = null

const showInMainWindow = (pageId: PageId) =>
  ipc
    .windowShowPage(pageId)
    .catch((error: unknown) => console.error('Could not show the page in the main window', error))

// The browser history drives the router, so the address bar's path is the current route outside React too.
export const openPage = (pageId: PageId, navigate: Navigate) => {
  if (isIdeWindow) {
    void showInMainWindow(pageId)
    return
  }
  if (pageId === 'bot') {
    useBots.getState().setDialog({ kind: 'gallery' })
    return
  }
  const page = PAGES.find((item): item is Exclude<(typeof PAGES)[number], { id: 'bot' }> => item.id === pageId)
  if (!page) return
  if (page.path !== null) {
    if (window.location.pathname !== page.path) void navigate({ to: page.path })
    return
  }
  const { pathname } = window.location
  if (fullPageOfPath(pathname) !== null || isSetupPath(pathname)) void navigate({ href: workspaceHref ?? '/threads' })
}

export const showPage = (pageId: PageId) => {
  if (isIdeWindow) void showInMainWindow(pageId)
  else if (pageNavigate !== null) openPage(pageId, pageNavigate)
}

// The bottom panel only shows beside the threads, so work that opens a terminal leaves a full page first.
export const leaveFullPage = () => {
  if (!isIdeWindow && fullPageOfPath(window.location.pathname) !== null) showPage('workspace')
}

export const watchPageRequests = (navigate: Navigate) => {
  pageNavigate = navigate
  const stop = ipc.onOpenPage((pageId) => {
    if (pageId === SETUP_PAGE) {
      openSetup(navigate)
      return
    }
    if (pageId === TOUR_PAGE) {
      openTour()
      return
    }
    const page = PAGES.find((item) => item.id === pageId)
    if (page) openPage(page.id, navigate)
  })
  return () => void stop.then((unlisten) => unlisten())
}
