import '@xterm/xterm/css/xterm.css'
import { msg, t } from '@lingui/core/macro'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { openUrl } from '@tauri-apps/plugin-opener'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal } from '@xterm/xterm'
import type { IDecoration, IMarker, ITerminalOptions, ITheme } from '@xterm/xterm'
import { toast } from 'sonner'
import type { Command, CommandResult } from '@mood-code/protocol'
import { parseRemotePath, remoteRoot } from '@/features/environments/mirror'
import type { RemotePath } from '@/features/environments/types'
import { notify } from '@/features/notifications/utils'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import type { TerminalEvent } from '@/lib/ipc'
import { isMacOS, sliceWhole } from '@/lib/utils'
import {
  ANSI_COLOURS,
  BELL_COOLDOWN_MS,
  DEFAULT_TERMINAL_FONT_SIZE,
  MAX_FOLDERS,
  MAX_PANES_PER_TAB,
  MAX_PHONE_COLUMNS,
  MAX_PHONE_ROWS,
  MAX_TERMINAL_TITLE_LENGTH,
  TERMINAL_PANEL_ATTRIBUTE
} from './constants'
import { placeLinks } from './place-links'
import { folderInMark } from './places'
import { useTerminals } from './store'
import type { CloseTarget, ProjectTerminalTab, TerminalRun } from './types'

// Set from the shell integration's OSC 133 marks: A prompt, B input, C running, D done.
type PromptState = 'unknown' | 'prompt' | 'input' | 'running' | 'done'

export type PaneActivity = 'running' | 'idle' | 'exited'

type Ghost = { typed: string; suffix: string; marker: IMarker; decoration: IDecoration | undefined }

type Pane = {
  term: Terminal
  fit: FitAddon
  webgl: WebglAddon | null
  host: HTMLDivElement
  cwd: string | null
  folders: ReadonlyArray<string>
  ptyId: number | null
  // Keystrokes typed before the shell has started; sent once it has.
  pending: string
  opened: boolean
  started: boolean
  disposed: boolean
  observer: ResizeObserver | null
  scope: string | null
  prompt: PromptState
  inputStart: { marker: IMarker; x: number } | null
  // Where zsh drew RPROMPT, so its text is not taken for typed input after the cursor.
  rightPrompt: { marker: IMarker; x: number } | null
  ghost: Ghost | null
  // The last answer for a prefix; it also answers every longer prefix it still matches.
  lastSuggestion: { prefix: string; command: string | null } | null
  suggestRequest: number
  onActivity: ((activity: PaneActivity) => void) | null
  // Set for a shell on another environment: its output arrives as that environment's events.
  remote: RemotePath | null
  remoteId: string | null
  outbox: string
  isSending: boolean
  lastBellAt: number
}

// xterm instances live outside React so a hidden panel keeps its shells and scrollback.
const panes = new Map<string, Pane>()
let focusTarget: string | 'active' | null = null
let focusBeforeOpen: HTMLElement | null = null

const activityListeners = new Set<() => void>()

const tellActivity = () => {
  for (const listener of activityListeners) listener()
}

export const onTerminalActivity = (listener: () => void) => {
  activityListeners.add(listener)
  return () => void activityListeners.delete(listener)
}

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

const behaviour = (): ITerminalOptions => {
  const settings = useSettings.getState()
  return {
    scrollback: Number(settings.terminalScrollback),
    scrollSensitivity: Number(settings.terminalScrollSpeed),
    fastScrollSensitivity: Number(settings.terminalFastScrollSpeed),
    scrollOnUserInput: settings.terminalScrollOnInput,
    cursorStyle: settings.terminalCursor,
    cursorBlink: settings.terminalCursorBlink,
    drawBoldTextInBrightColors: settings.terminalBoldBright,
    macOptionIsMeta: settings.terminalOptionAsAlt === 'both',
    // xterm selects the word under a right click on macOS, which would leave a selection behind every paste.
    rightClickSelectsWord: isMacOS() && !settings.terminalRightClickPaste
  }
}

const lineHeight = () => Number(useSettings.getState().terminalLineHeight)

const BEHAVIOUR_FIELDS = [
  'terminalScrollback',
  'terminalScrollSpeed',
  'terminalFastScrollSpeed',
  'terminalScrollOnInput',
  'terminalBoldBright',
  'terminalCursor',
  'terminalCursorBlink',
  'terminalOptionAsAlt',
  'terminalRightClickPaste'
] as const

const applyRenderer = (pane: Pane) => {
  if (!pane.opened || pane.disposed) return
  const mode = useSettings.getState().terminalGpu
  if (mode === 'off') {
    pane.webgl?.dispose()
    pane.webgl = null
    return
  }
  if (pane.webgl) return
  try {
    const addon = new WebglAddon()
    // WebKit caps live WebGL contexts; the oldest pane loses its own and falls back to the DOM renderer.
    addon.onContextLoss(() => {
      addon.dispose()
      if (pane.webgl === addon) pane.webgl = null
    })
    pane.term.loadAddon(addon)
    pane.webgl = addon
  } catch (error) {
    console.error('WebGL renderer failed', error)
    if (mode === 'on') toast.error(t`GPU acceleration is not available`, { description: String(error) })
  }
}

useSettings.subscribe((state, previous) => {
  if (BEHAVIOUR_FIELDS.some((field) => state[field] !== previous[field])) {
    const options = behaviour()
    panes.forEach((pane) => {
      pane.term.options = options
    })
  }
  if (state.terminalGpu !== previous.terminalGpu) {
    panes.forEach((pane) => {
      pane.webgl?.dispose()
      pane.webgl = null
      applyRenderer(pane)
    })
  }
  if (
    state.codeFontFamily !== previous.codeFontFamily ||
    state.terminalFontFamily !== previous.terminalFontFamily ||
    state.terminalLineHeight !== previous.terminalLineHeight
  ) {
    const fontFamily = cssVariable('--terminal-font-family')
    panes.forEach((pane, paneId) => {
      pane.term.options.fontFamily = fontFamily
      pane.term.options.lineHeight = lineHeight()
      fitPane(paneId, pane)
    })
  }
  const hasSameThemes = state.userThemes === previous.userThemes && state.pluginThemes === previous.pluginThemes
  if (state.theme === previous.theme && hasSameThemes) return
  const theme = terminalTheme()
  panes.forEach((pane) => {
    pane.term.options.theme = theme
  })
})

const fontSize = () => useSettings.getState().terminalFontSize ?? DEFAULT_TERMINAL_FONT_SIZE

const decode = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

const requestRemote = async (pane: Pane, command: Command): Promise<CommandResult | string> => {
  if (!pane.remote) return t`Not a remote terminal`
  try {
    const outcome = await ipc.environmentRequest(pane.remote.environmentId, command)
    return outcome.status === 'ok' ? outcome.result : outcome.error.message
  } catch (error) {
    return String(error)
  }
}

// One input request in flight per shell, so keystrokes arrive in order and fast typing stays under the rate limit.
const flushRemote = (pane: Pane) => {
  if (pane.isSending || pane.outbox === '' || pane.remoteId === null) return
  const data = pane.outbox
  pane.outbox = ''
  pane.isSending = true
  void requestRemote(pane, { type: 'terminalInput', terminalId: pane.remoteId, data }).then((result) => {
    pane.isSending = false
    if (typeof result === 'string') console.error('Remote terminal input failed', result)
    flushRemote(pane)
  })
}

const write = (pane: Pane, data: string) => {
  if (pane.remote) {
    if (pane.remoteId === null) pane.pending += data
    else {
      pane.outbox += data
      flushRemote(pane)
    }
    return
  }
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

const acceptedText = (event: KeyboardEvent, suffix: string) => {
  if (event.metaKey || event.shiftKey) return null
  if (event.key === 'ArrowRight' && !event.ctrlKey && !event.altKey) return suffix
  if (event.key === 'ArrowRight' && event.altKey && !event.ctrlKey) return suffix.match(/^\s*\S+/)?.[0] ?? suffix
  if (event.code === 'KeyF' && event.ctrlKey && !event.altKey) return suffix
  return null
}

// xterm's `macOptionIsMeta` covers both Option keys, so it is switched while the chosen one is held.
const followOptionSide = (pane: Pane, event: KeyboardEvent) => {
  const side = useSettings.getState().terminalOptionAsAlt
  if (side !== 'left' && side !== 'right') return
  const code = side === 'left' ? 'AltLeft' : 'AltRight'
  const isMeta = event.code === code ? event.type === 'keydown' : event.altKey && pane.term.options.macOptionIsMeta
  if (pane.term.options.macOptionIsMeta !== isMeta) pane.term.options.macOptionIsMeta = isMeta
}

const handleKey = (pane: Pane, event: KeyboardEvent) => {
  if (isMacOS()) followOptionSide(pane, event)
  const accepted = event.type === 'keydown' && pane.ghost ? acceptedText(event, pane.ghost.suffix) : null
  if (accepted !== null) {
    event.preventDefault()
    write(pane, accepted)
    hideGhost(pane)
    return false
  }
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
    fontFamily: cssVariable('--terminal-font-family'),
    fontSize: fontSize(),
    lineHeight: lineHeight(),
    ...behaviour(),
    // The ghost suggestion is a decoration, which xterm still gates behind its proposed API.
    allowProposedApi: true,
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
    webgl: null,
    host,
    cwd,
    folders: cwd === null ? [] : [cwd],
    ptyId: null,
    pending: '',
    opened: false,
    started: false,
    disposed: false,
    observer: null,
    scope: null,
    prompt: 'unknown',
    inputStart: null,
    rightPrompt: null,
    ghost: null,
    lastSuggestion: null,
    suggestRequest: 0,
    onActivity: null,
    remote: cwd === null ? null : parseRemotePath(cwd),
    remoteId: null,
    outbox: '',
    isSending: false,
    lastBellAt: 0
  }
  term.attachCustomKeyEventHandler((event) => handleKey(pane, event))
  term.parser.registerOscHandler(133, (data) => {
    handlePromptMark(pane, data)
    tellActivity()
    return true
  })
  term.parser.registerOscHandler(633, (data) => {
    const folder = folderInMark(data)
    if (folder !== null && folder !== pane.folders[0]) {
      const others = pane.folders.filter((item) => item !== folder && item !== cwd)
      pane.folders = [folder, ...others.slice(0, MAX_FOLDERS), ...(cwd === null || cwd === folder ? [] : [cwd])]
    }
    if (data !== 'R') return false
    pane.rightPrompt?.marker.dispose()
    const marker = term.registerMarker(0)
    pane.rightPrompt = marker ? { marker, x: term.buffer.active.cursorX } : null
    return true
  })
  term.parser.registerOscHandler(52, (data) => {
    copyFromProgram(data)
    return true
  })
  term.registerLinkProvider(placeLinks(term, cwd ?? '', () => pane.folders))
  host.addEventListener('mouseup', () => copySelection(pane))
  host.addEventListener('contextmenu', (event) => pasteOnRightClick(pane, event))
  term.onWriteParsed(() => refreshSuggestion(pane))
  term.buffer.onBufferChange(() => hideGhost(pane))
  term.onData((data) => write(pane, data))
  term.onBell(() => handleBell(paneId, pane))
  term.onResize(({ cols, rows }) => {
    hideGhost(pane)
    if (pane.remote && pane.remoteId !== null) {
      void requestRemote(pane, { type: 'terminalResize', terminalId: pane.remoteId, cols, rows })
      return
    }
    if (pane.ptyId === null) return
    ipc.terminalResize(pane.ptyId, cols, rows).catch((error: unknown) => console.error('Terminal resize failed', error))
  })
  panes.set(paneId, pane)
  return pane
}

// OSC 52 `c;<base64>` sets the clipboard. A `?` query would read it, which programs are never allowed to do.
const copyFromProgram = (data: string) => {
  if (!useSettings.getState().terminalOsc52) return
  const payload = data.slice(data.indexOf(';') + 1)
  if (payload === '' || payload === '?') return
  let text: string
  try {
    text = new TextDecoder().decode(decode(payload))
  } catch {
    return
  }
  writeText(text).catch((error: unknown) => console.error('Terminal clipboard write failed', error))
}

const copySelection = (pane: Pane) => {
  if (!useSettings.getState().terminalCopyOnSelect || !pane.term.hasSelection()) return
  navigator.clipboard
    .writeText(pane.term.getSelection())
    .catch((error: unknown) => console.error('Copy on select failed', error))
}

const pasteOnRightClick = (pane: Pane, event: MouseEvent) => {
  if (!useSettings.getState().terminalRightClickPaste || event.ctrlKey) return
  // A program with mouse reporting on (tmux, Vim) gets the right click itself.
  if (pane.term.modes.mouseTrackingMode !== 'none') return
  event.preventDefault()
  navigator.clipboard.readText().then(
    (text) => pane.term.paste(text),
    (error: unknown) => {
      const reason = String(error)
      toast.error(t`Could not paste: ${reason}`)
    }
  )
}

const handleBell = (paneId: string, pane: Pane) => {
  const now = Date.now()
  if (now - pane.lastBellAt < BELL_COOLDOWN_MS) return
  pane.lastBellAt = now
  const { tabs } = useTerminals.getState()
  const tab = tabs.find((item) => item.paneIds.includes(paneId))
  if (!tab) return
  void notify({
    event: 'terminalBell',
    title: terminalTitles(tabs).get(tab.id) ?? t`Terminal`,
    body: t`Rang the bell`,
    target: { kind: 'terminal', tabId: tab.id },
    isTargetShown: pane.host.isConnected && useLayout.getState().terminalOpen
  })
}

export const revealTerminalTab = (tabId: string) => {
  if (!useTerminals.getState().tabs.some((tab) => tab.id === tabId)) return
  useTerminals.getState().revealTab(tabId)
  useLayout.getState().setTerminalOpen(true)
  focusActivePane()
}

const handleEvent = (paneId: string, event: TerminalEvent) => {
  const pane = panes.get(paneId)
  if (!pane) return
  switch (event.type) {
    case 'data':
      pane.term.write(decode(event.data))
      return
    case 'scope':
      pane.scope = event.scope
      pane.lastSuggestion = null
      return
    case 'exit':
      removePane(paneId)
      return
  }
}

const handlePromptMark = (pane: Pane, data: string) => {
  switch (data.split(';')[0]) {
    case 'A':
      pane.prompt = 'prompt'
      return
    case 'B': {
      // The handler runs mid-parse, so the cursor is exactly where the typed text will start.
      pane.inputStart?.marker.dispose()
      const marker = pane.term.registerMarker(0)
      pane.inputStart = marker ? { marker, x: pane.term.buffer.active.cursorX } : null
      pane.prompt = 'input'
      return
    }
    case 'C':
      pane.onActivity?.('running')
      pane.prompt = 'running'
      pane.lastSuggestion = null
      hideGhost(pane)
      return
    case 'D':
      pane.onActivity?.('idle')
      pane.prompt = 'done'
      return
  }
}

const typedText = (pane: Pane) => {
  const { term, inputStart } = pane
  const buffer = term.buffer.active
  if (!inputStart || inputStart.marker.isDisposed || inputStart.marker.line < 0) return null
  const cursorLine = buffer.baseY + buffer.cursorY
  if (cursorLine < inputStart.marker.line) return null
  let text = ''
  // Rows past the first are not checked for isWrapped: zsh wraps with ` \r\e[K`, and that erase clears the flag.
  for (let y = inputStart.marker.line; y <= cursorLine; y++) {
    const line = buffer.getLine(y)
    if (!line) return null
    const start = y === inputStart.marker.line ? inputStart.x : 0
    const end = y === cursorLine ? buffer.cursorX : term.cols
    text += line.translateToString(false, start, end)
  }
  const promptX = rightPromptX(pane)
  const rest = buffer.getLine(cursorLine)?.translateToString(true, buffer.cursorX, promptX) ?? ''
  // trimRight only drops cells past the line's last content, and RPROMPT is content, so the gap before it stays.
  return (promptX === undefined ? rest : rest.trimEnd()).length > 0 ? null : text
}

// The column RPROMPT starts at on the cursor's row, when it is drawn there to the right of the cursor.
const rightPromptX = (pane: Pane) => {
  const { rightPrompt, term } = pane
  const buffer = term.buffer.active
  if (!rightPrompt || rightPrompt.marker.isDisposed || rightPrompt.marker.line !== buffer.baseY + buffer.cursorY) {
    return undefined
  }
  return rightPrompt.x > buffer.cursorX ? rightPrompt.x : undefined
}

const hideGhost = (pane: Pane) => {
  if (!pane.ghost) return
  pane.ghost.decoration?.dispose()
  pane.ghost.marker.dispose()
  pane.ghost = null
}

const showGhost = (pane: Pane, typed: string, command: string) => {
  hideGhost(pane)
  const { term } = pane
  const suffix = command.slice(typed.length)
  const x = term.buffer.active.cursorX
  const width = (rightPromptX(pane) ?? term.cols) - x
  const marker = term.registerMarker(0)
  if (!marker || width <= 0) return
  const decoration = term.registerDecoration({ marker, x, width })
  decoration?.onRender((element) => {
    element.textContent = suffix
    element.setAttribute('aria-hidden', 'true')
    Object.assign(element.style, {
      color: 'var(--muted-foreground)',
      fontFamily: term.options.fontFamily,
      fontSize: `${term.options.fontSize}px`,
      lineHeight: element.style.height,
      whiteSpace: 'pre',
      overflow: 'hidden',
      pointerEvents: 'none'
    })
  })
  pane.ghost = { typed, suffix, marker, decoration }
}

const refreshSuggestion = (pane: Pane) => {
  const isAtPrompt = pane.prompt === 'input' && pane.term.buffer.active.type === 'normal'
  const typed = isAtPrompt && pane.scope && useSettings.getState().terminalSuggestions ? typedText(pane) : null
  if (pane.ghost?.typed === typed && typed !== null) return
  hideGhost(pane)
  if (!typed || !pane.scope) return
  const cached = pane.lastSuggestion
  if (cached && typed.startsWith(cached.prefix)) {
    if (cached.command === null) return
    if (cached.command.startsWith(typed) && cached.command.length > typed.length) {
      showGhost(pane, typed, cached.command)
      return
    }
  }
  const request = ++pane.suggestRequest
  const scope = pane.scope
  ipc
    .historySuggest(scope, typed)
    .then((command) => {
      if (request !== pane.suggestRequest || pane.disposed || pane.scope !== scope) return
      pane.lastSuggestion = { prefix: typed, command }
      if (command !== null && typedText(pane) === typed) showGhost(pane, typed, command)
    })
    .catch((error: unknown) => console.error('Terminal suggestion failed', error))
}

export const clearTerminalHistory = async (scope: string | null) => {
  try {
    await ipc.historyClear(scope)
  } catch (error) {
    toast.error(t`Could not clear the terminal history`, { description: String(error) })
    return
  }
  panes.forEach((pane) => {
    pane.lastSuggestion = null
    hideGhost(pane)
  })
  toast.success(t`Terminal history cleared`)
}

const startRemoteShell = async (paneId: string, pane: Pane, remote: RemotePath) => {
  const { cols, rows } = pane.term
  const result = await requestRemote(
    pane,
    remote.projectId === null
      ? { type: 'desktopTerminalOpen', cols, rows }
      : { type: 'terminalOpen', projectId: remote.projectId, cols, rows }
  )
  if (typeof result === 'string' || (result.type !== 'terminalOpen' && result.type !== 'desktopTerminalOpen')) {
    toast.error(t`Could not start the terminal`, { description: typeof result === 'string' ? result : undefined })
    removePane(paneId)
    return
  }
  pane.remoteId = result.terminalId
  if (pane.disposed) {
    void requestRemote(pane, { type: 'terminalClose', terminalId: result.terminalId })
    return
  }
  pane.outbox += pane.pending
  pane.pending = ''
  flushRemote(pane)
}

const remotePanes = (environmentId: string) =>
  [...panes.entries()].filter(([, pane]) => pane.remote?.environmentId === environmentId)

export const remoteTerminalOutput = (environmentId: string, terminalId: string, data: string) => {
  for (const [, pane] of remotePanes(environmentId)) if (pane.remoteId === terminalId) pane.term.write(data)
}

export const remoteTerminalExited = (environmentId: string, terminalId: string) => {
  for (const [paneId, pane] of remotePanes(environmentId)) if (pane.remoteId === terminalId) removePane(paneId)
}

export const remoteTerminalsOffline = (environmentId: string) => {
  const notice = t`Connection lost. Reconnecting…`
  for (const [, pane] of remotePanes(environmentId)) pane.term.write(`\r\n\x1b[2m${notice}\x1b[0m\r\n`)
}

// A resize subscribes again and replays the shell's recent output, so the old screen is cleared first.
export const remoteTerminalsConnected = (environmentId: string) => {
  for (const [paneId, pane] of remotePanes(environmentId)) {
    if (pane.remoteId === null) continue
    pane.term.reset()
    const { cols, rows } = pane.term
    void requestRemote(pane, { type: 'terminalResize', terminalId: pane.remoteId, cols, rows }).then((result) => {
      if (typeof result === 'string') removePane(paneId)
    })
  }
}

const startShell = async (paneId: string, pane: Pane) => {
  pane.started = true
  tellActivity()
  if (pane.remote) return startRemoteShell(paneId, pane, pane.remote)
  const shell = useSettings.getState().terminalShell ?? null
  const projectRoots = useWorkspace.getState().projects.map((project) => project.path)
  try {
    const ptyId = await ipc.terminalOpen(pane.cwd, shell, projectRoots, pane.term.cols, pane.term.rows, (event) =>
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
    toast.error(t`Could not start the terminal`, { description: String(error) })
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
    applyRenderer(pane)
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
  pane.onActivity?.('exited')
  tellActivity()
  pane.observer?.disconnect()
  pane.host.remove()
  pane.term.dispose()
  if (pane.remote && pane.remoteId !== null) {
    void requestRemote(pane, { type: 'terminalClose', terminalId: pane.remoteId })
  }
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

const clip = (text: string) =>
  text.length > MAX_TERMINAL_TITLE_LENGTH ? `${sliceWhole(text, MAX_TERMINAL_TITLE_LENGTH - 1).trimEnd()}…` : text

const commandTitle = (text: string) => {
  const line = text
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.length > 0)
  return line === undefined ? t`Command` : clip(line)
}

export const commandInput = (command: string) => `${command.replace(/\r?\n/g, '\r')}\r`

// Store order is tab order, so "Terminal N" is the tab's place among its project's unnamed plain tabs.
export const terminalTitles = (tabs: ReadonlyArray<ProjectTerminalTab>, isTranslated = true) => {
  const counts = new Map<string | null, number>()
  const titles = new Map<string, string>()
  for (const tab of tabs) {
    const fixed = tab.customTitle ?? tab.commandTitle
    if (fixed !== null) {
      titles.set(tab.id, fixed)
      continue
    }
    const number = (counts.get(tab.cwdKey) ?? 0) + 1
    counts.set(tab.cwdKey, number)
    titles.set(tab.id, isTranslated ? t`Terminal ${number}` : `Terminal ${number}`)
  }
  return titles
}

export const renameTerminal = (tabId: string, text: string) => {
  const title = sliceWhole(text.trim(), MAX_TERMINAL_TITLE_LENGTH).trimEnd()
  useTerminals.getState().renameTab(tabId, title.length > 0 ? title : null)
}

const addTerminalTab = (paneId: string, cwdKey: string | null | undefined, title: string | null) => {
  const tabId = crypto.randomUUID()
  useTerminals
    .getState()
    .addTab({ id: tabId, customTitle: null, commandTitle: title, paneIds: [paneId], activePaneId: paneId }, cwdKey)
  return { tabId, paneId }
}

const commandPane = (
  cwd: string | null,
  input: string,
  onActivity?: (activity: PaneActivity, paneId: string) => void
) => {
  const paneId = crypto.randomUUID()
  const pane = createPane(paneId, cwd)
  // Typed before the shell's first prompt; the pty buffers it until the shell reads.
  pane.pending = input
  if (onActivity) pane.onActivity = (activity) => onActivity(activity, paneId)
  return paneId
}

// With `run`, the shell types the command once it starts and the tab is named after it, outside the numbering.
export const newTerminal = (cwd: string | null, cwdKey?: string | null, run?: TerminalRun) => {
  if (run) {
    const paneId = commandPane(cwd, commandInput(run.command))
    return addTerminalTab(paneId, cwdKey, commandTitle(run.title ?? run.command))
  }
  const paneId = crypto.randomUUID()
  createPane(paneId, cwd)
  focusTarget = paneId
  return addTerminalTab(paneId, cwdKey, null)
}

// A hidden panel never sizes its panes, and a pane starts its shell on its first size, so a phone's starts here.
export const openPhoneTerminal = async (cwd: string, cwdKey: string, cols: number, rows: number) => {
  const paneId = crypto.randomUUID()
  const pane = createPane(paneId, cwd)
  pane.term.resize(Math.min(Math.max(cols, 2), MAX_PHONE_COLUMNS), Math.min(Math.max(rows, 1), MAX_PHONE_ROWS))
  addTerminalTab(paneId, cwdKey, null)
  await startShell(paneId, pane)
  return pane.ptyId
}

export const phoneTerminals = (cwdKey: string) => {
  const { tabs } = useTerminals.getState()
  const titles = terminalTitles(tabs, false)
  return tabs
    .filter((tab) => tab.cwdKey === cwdKey)
    .flatMap((tab) =>
      tab.paneIds.flatMap((paneId, index) => {
        const pane = panes.get(paneId)
        if (!pane || pane.ptyId === null) return []
        const title = titles.get(tab.id) ?? 'Terminal'
        return [
          {
            terminalId: String(pane.ptyId),
            title: tab.paneIds.length > 1 ? `${title} (${index + 1})` : title,
            cols: pane.term.cols,
            rows: pane.term.rows
          }
        ]
      })
    )
}

export const paneProcesses = () =>
  new Map(
    [...panes].map(([paneId, pane]) => [
      paneId,
      { ptyId: pane.ptyId, environmentId: pane.remote?.environmentId ?? null }
    ])
  )

export const isPtyOpen = (ptyId: number) => [...panes.values()].some((pane) => pane.ptyId === ptyId)

export const closePtyTerminal = (ptyId: number) => {
  for (const [paneId, pane] of panes) {
    if (pane.ptyId !== ptyId) continue
    removePane(paneId)
    return true
  }
  return false
}

// Before the panel has first shown, `shownKey` is null and a tab filed under it would stay hidden.
export const commandTabKey = () => useTerminals.getState().shownKey ?? useWorkspace.getState().activeProjectKey

export const openEnvironmentTerminal = (environmentId: string, name: string) => {
  const paneId = crypto.randomUUID()
  createPane(paneId, remoteRoot(environmentId, null))
  focusTarget = paneId
  addTerminalTab(paneId, commandTabKey(), t`Terminal on ${name}`)
  useLayout.getState().setTerminalOpen(true)
}

export const openCommandTab = (
  title: string,
  cwd: string | null,
  cwdKey: string | null,
  input: string,
  onActivity?: (activity: PaneActivity, paneId: string) => void
) => addTerminalTab(commandPane(cwd, input, onActivity), cwdKey, commandTitle(title))

export const replaceTabShell = (
  tabId: string,
  oldPaneId: string,
  cwd: string,
  input: string,
  onActivity: (activity: PaneActivity, paneId: string) => void
) => {
  const paneId = commandPane(cwd, input, onActivity)
  useTerminals.getState().addPane(tabId, paneId)
  removePane(oldPaneId)
  return paneId
}

export const sendToPane = (paneId: string, data: string) => {
  const pane = panes.get(paneId)
  if (pane) write(pane, data)
  return pane !== undefined
}

export const splitTerminal = (tabId: string, cwd: string | null) => {
  const tab = useTerminals.getState().tabs.find((item) => item.id === tabId)
  if (!tab || tab.paneIds.length >= MAX_PANES_PER_TAB) return
  const paneId = crypto.randomUUID()
  createPane(paneId, panes.get(tab.activePaneId)?.cwd ?? cwd)
  focusTarget = paneId
  useTerminals.getState().addPane(tabId, paneId)
}

// Known only in shells with the OSC 133 integration; others always read as idle.
const isPaneBusy = (paneId: string) => panes.get(paneId)?.prompt === 'running'

// A shell that never says whether something runs in it counts as busy, so nobody loses what it runs.
export const busyFolders = () =>
  [...panes.values()].flatMap(({ cwd, remote, started, prompt }) =>
    cwd !== null && remote === null && started && (prompt === 'running' || prompt === 'unknown') ? [cwd] : []
  )

// Like `busyFolders`, for one tab.
export const mayTabBeBusy = (tabId: string) => {
  const tab = useTerminals.getState().tabs.find((item) => item.id === tabId)
  return tab?.paneIds.some((paneId) => ['running', 'unknown'].includes(panes.get(paneId)?.prompt ?? '')) ?? false
}

// Where every running shell is now, also one that waits at its prompt.
export const openFolders = (leftOut: ReadonlySet<string>) =>
  [...panes].flatMap(([paneId, { cwd, folders, remote, started }]) =>
    remote === null && started && !leftOut.has(paneId) ? [cwd, folders[0] ?? null].filter((path) => path !== null) : []
  )

const isTabBusy = (tabId: string) =>
  useTerminals
    .getState()
    .tabs.find((item) => item.id === tabId)
    ?.paneIds.some(isPaneBusy) ?? false

const closeTab = (tabId: string) => {
  const tab = useTerminals.getState().tabs.find((item) => item.id === tabId)
  tab?.paneIds.forEach(removePane)
}

const closeTarget = (target: CloseTarget) => (target.kind === 'tab' ? closeTab(target.id) : removePane(target.id))

export const askToClose = (target: CloseTarget) => {
  const isBusy = target.kind === 'tab' ? isTabBusy(target.id) : isPaneBusy(target.id)
  if (isBusy && useSettings.getState().confirmCloseTerminal) useTerminals.getState().setConfirmClose(target)
  else closeTarget(target)
}

export const confirmClose = () => {
  const { confirmClose: target, setConfirmClose } = useTerminals.getState()
  if (target) closeTarget(target)
  setConfirmClose(null)
}

export const clearPane = (paneId: string) => {
  const pane = panes.get(paneId)
  pane?.term.clear()
  pane?.term.focus()
}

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

const activeRoot = () => {
  const { projects, activeProjectKey } = useWorkspace.getState()
  if (activeProjectKey === null) return null
  return projects.find((project) => project.id === activeProjectKey)?.path ?? activeProjectKey
}

const shownTabs = () => {
  const { tabs, shownKey } = useTerminals.getState()
  return tabs.filter((tab) => tab.cwdKey === shownKey)
}

const activeTab = () => shownTabs().find((tab) => tab.id === useTerminals.getState().activeTabId)

const cycleTerminal = (step: 1 | -1) => {
  const tabs = shownTabs()
  const index = tabs.findIndex((tab) => tab.id === useTerminals.getState().activeTabId)
  const next = tabs.at((index + step) % tabs.length)
  if (!next) return
  useTerminals.getState().setActiveTab(next.id)
  focusActivePane()
}

registerCommands([
  {
    id: 'terminal.toggle',
    title: msg`Toggle terminal`,
    category: 'Terminal',
    defaultKeys: keys('Ctrl+Backquote'),
    when: 'always',
    inShell: true,
    run: ({ target }) => {
      const layout = useLayout.getState()
      if (!layout.terminalOpen) layout.setTerminalOpen(true)
      else if (target?.closest(`[${TERMINAL_PANEL_ATTRIBUTE}]`)) layout.setTerminalOpen(false)
      else focusActivePane()
    }
  },
  {
    id: 'terminal.new',
    title: msg`New terminal`,
    category: 'Terminal',
    defaultKeys: keys('Ctrl+Shift+Backquote'),
    when: 'always',
    inShell: true,
    run: () => {
      newTerminal(activeRoot(), useWorkspace.getState().activeProjectKey)
      useLayout.getState().setTerminalOpen(true)
    }
  },
  {
    id: 'terminal.split',
    title: msg`Split terminal`,
    category: 'Terminal',
    defaultKeys: keys('Meta+Backslash'),
    when: 'terminal',
    run: () => {
      const tab = activeTab()
      if (tab) splitTerminal(tab.id, activeRoot())
    }
  },
  {
    id: 'terminal.kill',
    title: msg`Kill terminal`,
    category: 'Terminal',
    defaultKeys: keys('Meta+KeyW'),
    when: 'terminal',
    run: () => {
      const tab = activeTab()
      if (tab) askToClose({ kind: 'pane', id: tab.activePaneId })
    }
  },
  {
    id: 'terminal.previous',
    title: msg`Previous terminal`,
    category: 'Terminal',
    defaultKeys: keys('Shift+Meta+BracketLeft'),
    when: 'terminal',
    run: () => cycleTerminal(-1)
  },
  {
    id: 'terminal.next',
    title: msg`Next terminal`,
    category: 'Terminal',
    defaultKeys: keys('Shift+Meta+BracketRight'),
    when: 'terminal',
    run: () => cycleTerminal(1)
  }
])
