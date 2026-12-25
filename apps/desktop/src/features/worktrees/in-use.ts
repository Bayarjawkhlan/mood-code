import { useEditor } from '@/features/editor/store'
import { openDocuments } from '@/features/editor/tabs'
import { askToClose, busyFolders, onTerminalActivity, openFolders } from '@/features/terminal/utils'
import { ipc } from '@/lib/ipc'
import type { InUse } from '@/lib/ipc'
import { isAbsolutePath } from '@/lib/parse'
import { ideWindowKey } from '@/lib/window'
import { isInside } from './targets'

// What the IDE windows say is in use, by the key of their project.
const elsewhere = new Map<string, Pick<InUse, 'paths' | 'open'>>()
const listeners = new Set<() => void>()

const inUseHere = () => {
  const { groups, dirty } = useEditor.getState()
  const unsaved = openDocuments(groups).filter((tab) => dirty[tab.id])
  return [...new Set([...unsaved.map((tab) => tab.path), ...busyFolders()])]
}

// The tab that ran a new worktree's setup command stays open for its output, by pane, and nobody works in it.
const setupTabs = new Map<string, { tabId: string; folder: string }>()

export const addSetupTab = (paneId: string, tabId: string, folder: string) =>
  void setupTabs.set(paneId, { tabId, folder })

export const closeSetupTabs = (target: string) => {
  for (const [paneId, { tabId, folder }] of setupTabs) {
    if (!isInside(folder, target)) continue
    setupTabs.delete(paneId)
    askToClose({ kind: 'tab', id: tabId })
  }
}

const openHere = () => {
  const documents = openDocuments(useEditor.getState().groups).map((tab) => tab.path)
  const window = isAbsolutePath(ideWindowKey) ? [ideWindowKey] : []
  return [...new Set([...documents, ...openFolders(new Set(setupTabs.keys())), ...window])]
}

export const isInUse = (target: string) =>
  [inUseHere(), ...[...elsewhere.values()].map(({ paths }) => paths)].some((paths) =>
    paths.some((path) => isInside(path, target))
  )

// Also true for what would lose nothing, like a file that is only open.
export const isOpenIn = (target: string) =>
  isInUse(target) ||
  [openHere(), ...[...elsewhere.values()].map(({ open }) => open)].some((paths) =>
    paths.some((path) => isInside(path, target))
  )

const onInUseHere = (listener: () => void) => {
  const stopEditor = useEditor.subscribe((state, previous) => {
    if (state.dirty !== previous.dirty || state.groups !== previous.groups) listener()
  })
  const stopTerminals = onTerminalActivity(listener)
  return () => {
    stopEditor()
    stopTerminals()
  }
}

export const onInUseChange = (listener: () => void) => {
  listeners.add(listener)
  const stop = onInUseHere(listener)
  return () => {
    listeners.delete(listener)
    stop()
  }
}

const logFailure = (error: unknown) => console.error('Could not share what is in use', error)

// An IDE window that opens again may have unsaved text in any of its tabs until it says what it has.
export const expectInUse = (windowKey: string, paths: Array<string>) =>
  void elsewhere.set(windowKey, { paths, open: isAbsolutePath(windowKey) ? [windowKey] : [] })

// Runs in the main window, which does every cleanup.
export const watchInUseElsewhere = () => {
  const stop = ipc.onInUse(({ windowKey, paths, open }) => {
    if (windowKey === null) return
    elsewhere.set(windowKey, { paths, open })
    for (const listener of listeners) listener()
  })
  stop.then(() => ipc.inUseSend({ windowKey: null, paths: [], open: [] })).catch(logFailure)
  return () => void stop.then((unlisten) => unlisten())
}

// Runs in an IDE window.
export const shareInUse = () => {
  let last = ''
  const send = () => {
    const inUse = { paths: inUseHere(), open: openHere() }
    const text = JSON.stringify(inUse)
    if (text === last) return
    last = text
    ipc.inUseSend({ windowKey: ideWindowKey, ...inUse }).catch(logFailure)
  }
  const stopHere = onInUseHere(send)
  const stopAsked = ipc.onInUse(({ windowKey }) => {
    if (windowKey !== null) return
    last = ''
    send()
  })
  send()
  return () => {
    stopHere()
    void stopAsked.then((unlisten) => unlisten())
  }
}

export const releaseInUse = () => ipc.inUseSend({ windowKey: ideWindowKey, paths: [], open: [] }).catch(logFailure)
