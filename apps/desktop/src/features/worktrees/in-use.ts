import { useEditor } from '@/features/editor/store'
import { openDocuments } from '@/features/editor/tabs'
import { busyFolders, onTerminalActivity } from '@/features/terminal/utils'
import { ipc } from '@/lib/ipc'
import { ideWindowKey } from '@/lib/window'
import { isInside } from './targets'

// What the IDE windows say is in use, by the key of their project.
const elsewhere = new Map<string, ReadonlyArray<string>>()
const listeners = new Set<() => void>()

const inUseHere = () => {
  const { groups, dirty } = useEditor.getState()
  const unsaved = openDocuments(groups).filter((tab) => dirty[tab.id])
  return [...new Set([...unsaved.map((tab) => tab.path), ...busyFolders()])]
}

export const isInUse = (target: string) =>
  [inUseHere(), ...elsewhere.values()].some((paths) => paths.some((path) => isInside(path, target)))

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
export const expectInUse = (windowKey: string, paths: ReadonlyArray<string>) => void elsewhere.set(windowKey, paths)

// Runs in the main window, which does every cleanup.
export const watchInUseElsewhere = () => {
  const stop = ipc.onInUse(({ windowKey, paths }) => {
    if (windowKey === null) return
    elsewhere.set(windowKey, paths)
    for (const listener of listeners) listener()
  })
  stop.then(() => ipc.inUseSend({ windowKey: null, paths: [] })).catch(logFailure)
  return () => void stop.then((unlisten) => unlisten())
}

// Runs in an IDE window.
export const shareInUse = () => {
  let last = ''
  const send = () => {
    const paths = inUseHere()
    const text = JSON.stringify(paths)
    if (text === last) return
    last = text
    ipc.inUseSend({ windowKey: ideWindowKey, paths }).catch(logFailure)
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

export const releaseInUse = () => ipc.inUseSend({ windowKey: ideWindowKey, paths: [] }).catch(logFailure)
