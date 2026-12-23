import type { MessageDescriptor } from '@lingui/core'
import type { useNavigate } from '@tanstack/react-router'
import type { Label } from '@/lib/i18n'
import type { COMMAND_CATEGORIES, COMMAND_WHENS } from './constants'

// One or two steps joined by a space ("Meta+KeyR KeyW"); a single combo is a one-step binding.
export type KeyBinding = string & { readonly __binding: true }

// Canonical form: modifiers in ⌃⌥⇧⌘ order, then the physical key code, joined by "+" ("Shift+Meta+KeyP").
export type KeyCombo = KeyBinding & { readonly __combo: true }

export type CommandCategory = (typeof COMMAND_CATEGORIES)[number]

export type CommandWhen = (typeof COMMAND_WHENS)[number]

// Where focus is, most specific first: the composer sits inside a thread.
export type FocusContext = Exclude<CommandWhen, 'always'> | 'palette' | 'field'

export type CommandRun = {
  // The element focused when the keys were pressed, or before the palette opened.
  target: Element | null
  navigate: ReturnType<typeof useNavigate>
}

export type Command = {
  id: string
  title: Label
  category: CommandCategory
  // The plugin a command comes from; the palette lists its commands under this name.
  source?: string
  defaultKeys: KeyBinding | null
  when: CommandWhen
  // The keys stand down here and reach the focused element (a palette's own ⌘1–⌘9, for example).
  unless?: FocusContext | ReadonlyArray<FocusContext>
  // ⌃ and ⌥ chords typed in a shell are the shell's own unless the command claims them.
  inShell?: true
  // Project script commands take their keys from the script, so Settings → Keybindings leaves them out and a
  // conflict replaced there clears the script's own shortcut.
  rebindable?: false
  clearKeys?: () => void
  run: (context: CommandRun) => void
}

// A command id absent here uses its default keys; null means the user removed its shortcut.
export type KeyOverrides = Record<string, KeyBinding | null>

export type RecordHint =
  | { kind: 'reserved'; combo: KeyCombo; action: MessageDescriptor }
  | { kind: 'noModifier'; combo: KeyCombo }

export type Recorder =
  | { kind: 'idle' }
  | { kind: 'recording'; commandId: string; hint: RecordHint | null; firstStep: KeyCombo | null }
  | { kind: 'conflict'; commandId: string; combo: KeyBinding; otherId: string }

export type ShortcutsSnapshot = { overrides: KeyOverrides; defaultsVersion: number }

export type KeyConflict = { combo: KeyBinding; commands: Array<Command> }
