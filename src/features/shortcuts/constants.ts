export const COMMAND_CATEGORIES = ['General', 'View', 'Session', 'Editor', 'Terminal', 'Scripts'] as const

export const SESSION_JUMP_COUNT = 9

export const ISSUES_URL = 'https://github.com/Bayarjawkhlan/mood-code/issues/new'

// How long the recorder waits after a first step for a second key before recording a single combination.
export const SECOND_STEP_MS = 1000

export const COMMAND_WHENS = ['always', 'terminal', 'editor', 'composer', 'session'] as const

// Bump with a new entry in OLD_DEFAULTS whenever a default changes.
export const DEFAULTS_VERSION = 1

// A saved binding equal to a command's old default is dropped on load, so the user gets the new default.
export const OLD_DEFAULTS: Record<number, Record<string, ReadonlyArray<string>>> = {
  1: {
    'view.toggleSidebar': ['Meta+KeyB'],
    'view.sourceControl': ['Shift+Meta+KeyG'],
    'session.newWithoutProject': ['Alt+Meta+KeyN']
  }
}

// Display and canonical order follow macOS menus: ⌃⌥⇧⌘.
export const MODIFIERS = [
  { name: 'Ctrl', symbol: '⌃', spoken: 'Control', flag: 'ctrlKey' },
  { name: 'Alt', symbol: '⌥', spoken: 'Option', flag: 'altKey' },
  { name: 'Shift', symbol: '⇧', spoken: 'Shift', flag: 'shiftKey' },
  { name: 'Meta', symbol: '⌘', spoken: 'Command', flag: 'metaKey' }
] as const

export const NAMED_KEYS: Record<string, { label: string; spoken: string }> = {
  Enter: { label: '↵', spoken: 'Return' },
  Escape: { label: '⎋', spoken: 'Escape' },
  Backspace: { label: '⌫', spoken: 'Delete' },
  Delete: { label: '⌦', spoken: 'Forward delete' },
  Tab: { label: '⇥', spoken: 'Tab' },
  Space: { label: 'Space', spoken: 'Space' },
  ArrowUp: { label: '↑', spoken: 'Up arrow' },
  ArrowDown: { label: '↓', spoken: 'Down arrow' },
  ArrowLeft: { label: '←', spoken: 'Left arrow' },
  ArrowRight: { label: '→', spoken: 'Right arrow' },
  Home: { label: 'Home', spoken: 'Home' },
  End: { label: 'End', spoken: 'End' },
  PageUp: { label: 'PgUp', spoken: 'Page up' },
  PageDown: { label: 'PgDn', spoken: 'Page down' },
  Comma: { label: ',', spoken: 'Comma' },
  Period: { label: '.', spoken: 'Period' },
  Slash: { label: '/', spoken: 'Slash' },
  Backslash: { label: '\\', spoken: 'Backslash' },
  Semicolon: { label: ';', spoken: 'Semicolon' },
  Quote: { label: "'", spoken: 'Quote' },
  BracketLeft: { label: '[', spoken: 'Left bracket' },
  BracketRight: { label: ']', spoken: 'Right bracket' },
  Minus: { label: '-', spoken: 'Minus' },
  Equal: { label: '=', spoken: 'Equals' },
  Backquote: { label: '`', spoken: 'Backtick' }
}

// Binding these would take copy, paste, undo or a system action away from every text field.
export const RESERVED_COMBOS: Record<string, string> = {
  'Meta+KeyC': 'Copy',
  'Meta+KeyV': 'Paste',
  'Meta+KeyX': 'Cut',
  'Meta+KeyA': 'Select all',
  'Meta+KeyZ': 'Undo',
  'Shift+Meta+KeyZ': 'Redo',
  'Meta+KeyQ': 'Quit',
  'Meta+KeyH': 'Hide',
  'Meta+KeyM': 'Minimise',
  'Meta+Tab': 'Switch apps'
}
