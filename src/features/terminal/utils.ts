import '@xterm/xterm/css/xterm.css'

import { openUrl } from '@tauri-apps/plugin-opener'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { type ITheme, Terminal } from '@xterm/xterm'
import { toast } from 'sonner'

import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { useWorkspace } from '@/features/workspace/store'
import { findProject, useActiveSessionId } from '@/features/workspace/utils'
import { ipc, type TerminalEvent } from '@/lib/ipc'

import { ANSI_COLOURS, DEFAULT_TERMINAL_FONT_SIZE, MAX_PANES_PER_TAB, TERMINAL_PANEL_ATTRIBUTE } from './constants'
import { useTerminals } from './store'

type Pane = {
  term: Terminal
  fit: FitAddon
  host: HTMLDivElement
  cwd: string | null
  ptyId: number | null
  // Keystrokes typed before the shell has started; sent once it has.
  pending: string
  opened: boolean
  started: boolean
  disposed: boolean
  observer: ResizeObserver | null
}

// xterm instances live outside React so a hidden panel keeps its shells and scrollback.
const panes = new Map<string, Pane>()
let tabCounter = 0
let focusTarget: string | 'active' | null = null
let focusBeforeOpen: HTMLElement | null = null

const cssVariable = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

const terminalTheme = (): ITheme => {
  const theme: ITheme = {
    background: cssVariable('--background'),
    foreground: cssVariable('--foreground'),
    cursor: cssVariable('--code-cursor'),
    cursorAccent: cssVariable('--background'),
    selectionBackground: cssVariable('--code-selection')
  }
  for (const [key, variable] of ANSI_COLOURS) theme[key] = cssVariable(variable)
  return theme
}

const fontSize = () => useSettings.getState().terminalFontSize ?? DEFAULT_TERMINAL_FONT_SIZE

const decode = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

const write = (pane: Pane, data: string) => {
  if (pane.ptyId === null) {
    pane.pending += data
    return
  }
  ipc.terminalWrite(pane.ptyId, data).catch((error: unknown) => console.error('Terminal write failed', error))
}

// macOS terminal habits: ⌘← / ⌘→ jump to line start / end (Ctrl-A / Ctrl-E), ⌘⌫ deletes the line (Ctrl-U).
const META_SEQUENCES: Record<string, string> = {
  ArrowLeft: '\x01',
  ArrowRight: '\x05',
  Backspace: '\x15'
}

const handleKey = (pane: Pane, event: KeyboardEvent) => {
  if (event.type !== 'keydown' || !event.metaKey || event.ctrlKey) return true
  if (event.altKey || event.shiftKey) return false
  const sequence = META_SEQUENCES[event.key]
  if (event.key === 'k') pane.term.clear()
  else if (event.key === 'a') pane.term.selectAll()
  else if (sequence) write(pane, sequence)
  else return false
  event.preventDefault()
  // Every other ⌘ chord belongs to the app (⌘J, ⌘P) or to the web view (copy, paste).
  return false
}

const createPane = (paneId: string, cwd: string | null) => {
  const term = new Terminal({
    fontFamily: cssVariable('--font-mono'),
    fontSize: fontSize(),
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 10_000,
    // WCAG AA: xterm lightens any ANSI colour that would fall under 4.5:1 on its background.
    minimumContrastRatio: 4.5,
    theme: terminalTheme()
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.loadAddon(new WebLinksAddon((_event, uri) => void openUrl(uri)))
  const host = document.createElement('div')
  host.className = 'h-full w-full'
  const pane: Pane = {
    term,
    fit,
    host,
    cwd,
    ptyId: null,
    pending: '',
    opened: false,
    started: false,
    disposed: false,
    observer: null
  }
  term.attachCustomKeyEventHandler((event) => handleKey(pane, event))
  term.onData((data) => write(pane, data))
  term.onResize(({ cols, rows }) => {
    if (pane.ptyId === null) return
    ipc.terminalResize(pane.ptyId, cols, rows).catch((error: unknown) => console.error('Terminal resize failed', error))
  })
  panes.set(paneId, pane)
}

const handleEvent = (paneId: string, event: TerminalEvent) => {
  const pane = panes.get(paneId)
  if (!pane) return
  switch (event.type) {
    case 'data':
      pane.term.write(decode(event.data))
      return
    case 'exit':
      removePane(paneId)
      return
  }
}

const startShell = async (paneId: string, pane: Pane) => {
  pane.started = true
  const shell = useSettings.getState().terminalShell ?? null
  try {
    const ptyId = await ipc.terminalOpen(pane.cwd, shell, pane.term.cols, pane.term.rows, (event) =>
      handleEvent(paneId, event)
    )
    if (pane.disposed) {
      void ipc.terminalClose(ptyId)
      return
    }
    pane.ptyId = ptyId
    if (pane.pending) {
      write(pane, pane.pending)
      pane.pending = ''
    }
  } catch (error) {
    toast.error('Could not start the terminal', { description: String(error) })
    removePane(paneId)
  }
}

const fitPane = (paneId: string, pane: Pane) => {
  if (!pane.host.isConnected || pane.host.clientWidth === 0 || pane.host.clientHeight === 0) return
  pane.fit.fit()
  if (!pane.started) void startShell(paneId, pane)
}

export const attachPane = (paneId: string, container: HTMLElement) => {
  const pane = panes.get(paneId)
  if (!pane) return
  container.appendChild(pane.host)
  if (!pane.opened) {
    pane.term.open(pane.host)
    pane.opened = true
  }
  let frame = 0
  pane.observer?.disconnect()
  pane.observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => fitPane(paneId, pane))
  })
  pane.observer.observe(pane.host)
  fitPane(paneId, pane)
  pane.term.refresh(0, pane.term.rows - 1)
  if (focusTarget === paneId || (focusTarget === 'active' && isActivePane(paneId))) {
    focusTarget = null
    pane.term.focus()
  }
}

export const detachPane = (paneId: string) => {
  const pane = panes.get(paneId)
  if (!pane) return
  // A remount (moving the panel, StrictMode) detaches a focused pane; the next attach gives focus back.
  if (pane.host.contains(document.activeElement)) focusTarget = paneId
  pane.observer?.disconnect()
  pane.observer = null
  pane.host.remove()
}

const isActivePane = (paneId: string) => {
  const { tabs, activeTabId } = useTerminals.getState()
  return tabs.find((tab) => tab.id === activeTabId)?.activePaneId === paneId
}

const disposePane = (paneId: string) => {
  const pane = panes.get(paneId)
  if (!pane) return
  panes.delete(paneId)
  pane.disposed = true
  pane.observer?.disconnect()
  pane.host.remove()
  pane.term.dispose()
  if (pane.ptyId !== null) {
    ipc.terminalClose(pane.ptyId).catch((error: unknown) => console.error('Terminal close failed', error))
  }
}

export const removePane = (paneId: string) => {
  disposePane(paneId)
  useTerminals.getState().removePane(paneId)
  if (useTerminals.getState().tabs.length === 0) useLayout.getState().setTerminalOpen(false)
  else focusActivePane()
}

export const newTerminal = (cwd: string | null) => {
  tabCounter += 1
  const paneId = crypto.randomUUID()
  createPane(paneId, cwd)
  focusTarget = paneId
  useTerminals.getState().addTab({
    id: crypto.randomUUID(),
    title: `Terminal ${tabCounter}`,
    paneIds: [paneId],
    activePaneId: paneId
  })
}

export const splitTerminal = (tabId: string, cwd: string | null) => {
  const tab = useTerminals.getState().tabs.find((item) => item.id === tabId)
  if (!tab || tab.paneIds.length >= MAX_PANES_PER_TAB) return
  const paneId = crypto.randomUUID()
  createPane(paneId, panes.get(tab.activePaneId)?.cwd ?? cwd)
  focusTarget = paneId
  useTerminals.getState().addPane(tabId, paneId)
}

export const closeTab = (tabId: string) => {
  const tab = useTerminals.getState().tabs.find((item) => item.id === tabId)
  tab?.paneIds.forEach(removePane)
}

export const clearPane = (paneId: string) => {
  const pane = panes.get(paneId)
  pane?.term.clear()
  pane?.term.focus()
}

export const focusPane = (paneId: string) => panes.get(paneId)?.term.focus()

export const focusActivePane = () => {
  const { tabs, activeTabId } = useTerminals.getState()
  const paneId = tabs.find((tab) => tab.id === activeTabId)?.activePaneId
  const pane = paneId ? panes.get(paneId) : undefined
  if (pane?.host.isConnected) pane.term.focus()
  else focusTarget = 'active'
}

export const setTerminalFontSize = (size: number) => {
  panes.forEach((pane, paneId) => {
    if (pane.term.options.fontSize === size) return
    pane.term.options.fontSize = size
    fitPane(paneId, pane)
  })
}

// Opening the panel focuses its terminal; closing it hands focus back to where it was, if it was inside the panel.
export const watchTerminalFocus = () =>
  useLayout.subscribe((state, previous) => {
    if (state.terminalOpen === previous.terminalOpen) return
    if (state.terminalOpen) {
      focusBeforeOpen = document.activeElement instanceof HTMLElement ? document.activeElement : null
      focusTarget = 'active'
      return
    }
    focusTarget = null
    const active = document.activeElement
    // Killing the last terminal removes the focused element first, so focus already fell back to <body>.
    const hadFocus = !active || active === document.body || active.closest(`[${TERMINAL_PANEL_ATTRIBUTE}]`)
    if (hadFocus && focusBeforeOpen?.isConnected) focusBeforeOpen.focus()
    else if (hadFocus && active instanceof HTMLElement) active.blur()
    focusBeforeOpen = null
  })

export const isInTerminal = (target: EventTarget | null) =>
  target instanceof Element && target.closest('.xterm') !== null

export const useTerminalCwd = () => {
  const sessionId = useActiveSessionId()
  return useWorkspace((state) => {
    const session = state.sessions.find((item) => item.id === sessionId)
    if (!session) return findProject(state.projects, state.draftProject)?.path ?? null
    if (session.projectId === null) return session.scratchPath
    return state.projects.find((project) => project.id === session.projectId)?.path ?? null
  })
}
