import type { useNavigate } from '@tanstack/react-router'

import type { COMMAND_CATEGORIES, MODIFIERS } from './constants'

// Canonical form: modifiers in ⌃⌥⇧⌘ order, then the physical key code, joined by "+" ("Shift+Meta+KeyP").
export type KeyCombo = string & { readonly __brand: 'KeyCombo' }

export type Modifier = (typeof MODIFIERS)[number]['name']

export type CommandCategory = (typeof COMMAND_CATEGORIES)[number]

export type CommandContext = 'global' | 'editor' | 'composer'

export type CommandRun = {
  // The element focused when the keys were pressed, or before the palette opened.
  target: Element | null
  navigate: ReturnType<typeof useNavigate>
}

export type Command = {
  id: string
  title: string
  category: CommandCategory
  defaultKeys: KeyCombo | null
  when?: CommandContext
  // Project script commands take their keys from the script, so Settings → Keybindings leaves them out.
  rebindable?: false
  run: (context: CommandRun) => void
}

// A command id absent here uses its default keys; null means the user removed its shortcut.
export type KeyOverrides = Record<string, KeyCombo | null>

export type RecordHint = { kind: 'reserved'; combo: KeyCombo; action: string } | { kind: 'noModifier'; combo: KeyCombo }

export type Recorder =
  | { kind: 'idle' }
  | { kind: 'recording'; commandId: string; hint: RecordHint | null }
  | { kind: 'conflict'; commandId: string; combo: KeyCombo; otherId: string }

export type ShortcutsSnapshot = { overrides: KeyOverrides }
