import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

export const COMMAND_CATEGORIES = [
  'General',
  'View',
  'Thread',
  'Editor',
  'Files',
  'Terminal',
  'Scripts',
  'Plugins'
] as const

export const CATEGORY_LABELS: Record<(typeof COMMAND_CATEGORIES)[number], MessageDescriptor> = {
  General: msg`General`,
  View: msg`View`,
  Thread: msg`Thread`,
  Editor: msg`Editor`,
  Files: msg`Files`,
  Terminal: msg`Terminal`,
  Scripts: msg`Scripts`,
  Plugins: msg`Plugins`
}

export const THREAD_JUMP_COUNT = 9

// An IDE window has no threads, threads sidebar or main-window dialogs, so these stay out of its registry. Page
// commands stay in: from an IDE window they bring the main window forward on that page.
export const MAIN_WINDOW_COMMANDS: ReadonlySet<string> = new Set([
  'general.addProject',
  'view.toggleSidebar',
  'view.searchThreads',
  'view.back',
  'view.forward',
  'view.openIdeWindow',
  'schedules.new',
  'skills.installFromLink',
  'remote.phoneAccess',
  'simulators.open'
])

// The one command that still runs while the break layer or the tour covers the app.
export const CLOSE_WINDOW_COMMAND = 'general.closeWindow'

export const THREAD_SELECTOR = '[data-shortcut-context="thread"]'

export const ISSUES_URL = 'https://github.com/Bayarjawkhlan/mood-code/issues/new'

// How long the recorder waits after a first step for a second key before recording a single combination.
export const SECOND_STEP_MS = 1000

export const COMMAND_WHENS = ['always', 'terminal', 'excerpts', 'editor', 'files', 'composer', 'thread'] as const

// Bump with a new entry in OLD_DEFAULTS whenever a default changes.
export const DEFAULTS_VERSION = 2

// A saved binding equal to a command's old default is dropped on load, so the user gets the new default.
export const OLD_DEFAULTS: Record<number, Record<string, ReadonlyArray<string>>> = {
  1: {
    'view.toggleSidebar': ['Meta+KeyB'],
    'view.sourceControl': ['Shift+Meta+KeyG'],
    'thread.newWithoutProject': ['Alt+Meta+KeyN']
  },
  2: {
    'view.inbox': ['Shift+Meta+KeyI']
  }
}

// Display and canonical order follow macOS menus: ⌃⌥⇧⌘.
export const MODIFIERS = [
  { name: 'Ctrl', symbol: '⌃', spoken: msg({ message: 'Control', context: 'key' }), flag: 'ctrlKey' },
  { name: 'Alt', symbol: '⌥', spoken: msg({ message: 'Option', context: 'key' }), flag: 'altKey' },
  { name: 'Shift', symbol: '⇧', spoken: msg({ message: 'Shift', context: 'key' }), flag: 'shiftKey' },
  { name: 'Meta', symbol: '⌘', spoken: msg({ message: 'Command', context: 'key' }), flag: 'metaKey' }
] as const

export const NAMED_KEYS: Record<string, { label: string; spoken: MessageDescriptor }> = {
  Enter: { label: '↵', spoken: msg({ message: 'Return', context: 'key' }) },
  Escape: { label: '⎋', spoken: msg({ message: 'Escape', context: 'key' }) },
  Backspace: { label: '⌫', spoken: msg({ message: 'Delete', context: 'key' }) },
  Delete: { label: '⌦', spoken: msg({ message: 'Forward delete', context: 'key' }) },
  Tab: { label: '⇥', spoken: msg({ message: 'Tab', context: 'key' }) },
  Space: { label: 'Space', spoken: msg({ message: 'Space', context: 'key' }) },
  ArrowUp: { label: '↑', spoken: msg({ message: 'Up arrow', context: 'key' }) },
  ArrowDown: { label: '↓', spoken: msg({ message: 'Down arrow', context: 'key' }) },
  ArrowLeft: { label: '←', spoken: msg({ message: 'Left arrow', context: 'key' }) },
  ArrowRight: { label: '→', spoken: msg({ message: 'Right arrow', context: 'key' }) },
  Home: { label: 'Home', spoken: msg({ message: 'Home', context: 'key' }) },
  End: { label: 'End', spoken: msg({ message: 'End', context: 'key' }) },
  PageUp: { label: 'PgUp', spoken: msg({ message: 'Page up', context: 'key' }) },
  PageDown: { label: 'PgDn', spoken: msg({ message: 'Page down', context: 'key' }) },
  Comma: { label: ',', spoken: msg({ message: 'Comma', context: 'key' }) },
  Period: { label: '.', spoken: msg({ message: 'Period', context: 'key' }) },
  Slash: { label: '/', spoken: msg({ message: 'Slash', context: 'key' }) },
  Backslash: { label: '\\', spoken: msg({ message: 'Backslash', context: 'key' }) },
  Semicolon: { label: ';', spoken: msg({ message: 'Semicolon', context: 'key' }) },
  Quote: { label: "'", spoken: msg({ message: 'Quote', context: 'key' }) },
  BracketLeft: { label: '[', spoken: msg({ message: 'Left bracket', context: 'key' }) },
  BracketRight: { label: ']', spoken: msg({ message: 'Right bracket', context: 'key' }) },
  Minus: { label: '-', spoken: msg({ message: 'Minus', context: 'key' }) },
  Equal: { label: '=', spoken: msg({ message: 'Equals', context: 'key' }) },
  Backquote: { label: '`', spoken: msg({ message: 'Backtick', context: 'key' }) }
}

// Binding these would take copy, paste, undo or a system action away from every text field.
export const RESERVED_COMBOS: Record<string, MessageDescriptor> = {
  'Meta+KeyC': msg`Copy`,
  'Meta+KeyV': msg`Paste`,
  'Meta+KeyX': msg`Cut`,
  'Meta+KeyA': msg`Select all`,
  'Meta+KeyZ': msg`Undo`,
  'Shift+Meta+KeyZ': msg`Redo`,
  'Meta+KeyQ': msg`Quit`,
  'Meta+KeyH': msg`Hide`,
  'Meta+KeyM': msg`Minimise`,
  'Meta+Tab': msg`Switch apps`
}
