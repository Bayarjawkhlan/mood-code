import { create } from 'zustand'

import { RESERVED_COMBOS } from './constants'
import type { Command, KeyCombo, KeyOverrides, Recorder, ShortcutsSnapshot } from './types'
import { findConflict, isTypingSafe, keysOf, parseCombo, withKeys } from './utils'

type ShortcutsStore = {
  commands: Record<string, Command>
  overrides: KeyOverrides
  recorder: Recorder
  paletteOpen: boolean
  register: (commands: ReadonlyArray<Command>) => void
  unregister: (commandIds: ReadonlyArray<string>) => void
  setKeys: (commandId: string, combo: KeyCombo | null) => void
  resetKeys: (commandId: string) => void
  resetAll: () => void
  startRecording: (commandId: string) => void
  cancelRecording: () => void
  recordKeys: (combo: KeyCombo) => void
  replaceConflict: () => void
  setPaletteOpen: (paletteOpen: boolean) => void
}

const IDLE: Recorder = { kind: 'idle' }

export const useShortcuts = create<ShortcutsStore>()((set, get) => ({
  commands: {},
  overrides: {},
  recorder: IDLE,
  paletteOpen: false,
  register: (commands) =>
    set((state) => ({
      commands: { ...state.commands, ...Object.fromEntries(commands.map((command) => [command.id, command])) }
    })),
  unregister: (commandIds) =>
    set((state) => ({
      commands: Object.fromEntries(Object.entries(state.commands).filter(([id]) => !commandIds.includes(id)))
    })),
  setKeys: (commandId, combo) => {
    const command = get().commands[commandId]
    if (command) set((state) => ({ overrides: withKeys(state.overrides, command, combo), recorder: IDLE }))
  },
  resetKeys: (commandId) => {
    const { commands, overrides } = get()
    const command = commands[commandId]
    if (!command) return
    const combo = command.defaultKeys
    const other = combo ? findConflict(Object.values(commands), overrides, commandId, combo) : undefined
    if (combo && other) return set({ recorder: { kind: 'conflict', commandId, combo, otherId: other.id } })
    set({ overrides: withKeys(overrides, command, combo), recorder: IDLE })
  },
  resetAll: () => set({ overrides: {}, recorder: IDLE }),
  startRecording: (commandId) => set({ recorder: { kind: 'recording', commandId, hint: null } }),
  cancelRecording: () => set({ recorder: IDLE }),
  recordKeys: (combo) => {
    const { recorder, commands, overrides, setKeys } = get()
    if (recorder.kind !== 'recording') return
    const action = RESERVED_COMBOS[combo]
    if (action) return set({ recorder: { ...recorder, hint: { kind: 'reserved', combo, action } } })
    if (!isTypingSafe(combo)) return set({ recorder: { ...recorder, hint: { kind: 'noModifier', combo } } })
    const other = findConflict(Object.values(commands), overrides, recorder.commandId, combo)
    if (other) return set({ recorder: { kind: 'conflict', commandId: recorder.commandId, combo, otherId: other.id } })
    setKeys(recorder.commandId, combo)
  },
  replaceConflict: () => {
    const { recorder, commands } = get()
    if (recorder.kind !== 'conflict') return
    const command = commands[recorder.commandId]
    const other = commands[recorder.otherId]
    if (!command || !other) return set({ recorder: IDLE })
    set((state) => ({
      overrides: withKeys(withKeys(state.overrides, other, null), command, recorder.combo),
      recorder: IDLE
    }))
  },
  setPaletteOpen: (paletteOpen) => set({ paletteOpen })
}))

export const registerCommands = (commands: ReadonlyArray<Command>) => useShortcuts.getState().register(commands)

export const useCommandKeys = (commandId: string | undefined) =>
  useShortcuts((state) => {
    const command = commandId === undefined ? undefined : state.commands[commandId]
    return command ? keysOf(command, state.overrides) : null
  })

export const shortcutsSnapshot = (): ShortcutsSnapshot => ({ overrides: useShortcuts.getState().overrides })

export const hydrateShortcuts = (data: unknown) => {
  if (typeof data !== 'object' || data === null || !('overrides' in data)) return
  const { overrides } = data
  if (typeof overrides !== 'object' || overrides === null) return
  const parsed: KeyOverrides = {}
  for (const [commandId, value] of Object.entries(overrides)) {
    const combo = value === null ? null : parseCombo(value)
    if (value === null || combo) parsed[commandId] = combo
  }
  useShortcuts.setState({ overrides: parsed })
}
