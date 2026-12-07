import { THREAD_JUMP_COUNT } from '@/features/shortcuts/constants'
import type { NativeMenuItem } from '@/lib/ipc'

import type { MenuDef, MenuItemDef } from './types'

const command = (title: string, commandId: string): MenuItemDef => ({ kind: 'command', title, command: commandId })

const native = (item: NativeMenuItem): MenuItemDef => ({ kind: 'native', item })

const SEPARATOR: MenuItemDef = { kind: 'separator' }

// Rust only builds these in debug builds.
const DEBUG_ITEMS: ReadonlyArray<MenuItemDef> = import.meta.env.DEV
  ? [SEPARATOR, native('reload'), native('devtools')]
  : []

export const APP_MENU_ITEMS: ReadonlyArray<MenuItemDef> = [
  command('Check for Updates…', 'general.checkForUpdates'),
  SEPARATOR,
  command('Settings…', 'general.settings')
]

export const MENUS: ReadonlyArray<MenuDef> = [
  {
    title: 'File',
    role: null,
    items: [
      command('New Thread', 'thread.new'),
      command('New Thread Without Project', 'thread.newWithoutProject'),
      command('Add Project…', 'general.addProject'),
      SEPARATOR,
      command('Save', 'editor.save'),
      command('Reopen Closed Tab', 'editor.reopenClosedTab'),
      SEPARATOR,
      { kind: 'byFocus', title: 'Close', commands: ['editor.closeTab', 'terminal.kill', 'thread.closeSplit'] },
      command('Close Others', 'editor.closeOthers'),
      command('Close Saved', 'editor.closeSaved'),
      command('Close All', 'editor.closeAll'),
      command('Close Window', 'general.closeWindow'),
      SEPARATOR,
      command('Copy Path', 'editor.copyPath'),
      command('Copy Relative Path', 'editor.copyRelativePath'),
      command('Reveal in Finder', 'editor.revealInFinder')
    ]
  },
  {
    title: 'Edit',
    role: null,
    items: [
      native('undo'),
      native('redo'),
      SEPARATOR,
      native('cut'),
      native('copy'),
      native('paste'),
      SEPARATOR,
      command('Find', 'editor.find'),
      command('Find in Files', 'view.search'),
      SEPARATOR,
      command('Format Document', 'editor.format')
    ]
  },
  {
    title: 'Selection',
    role: null,
    items: [
      native('selectAll'),
      command('Expand Selection', 'editor.expandSelection'),
      SEPARATOR,
      command('Copy Line Up', 'editor.copyLineUp'),
      command('Copy Line Down', 'editor.copyLineDown'),
      command('Move Line Up', 'editor.moveLineUp'),
      command('Move Line Down', 'editor.moveLineDown'),
      SEPARATOR,
      command('Add Next Occurrence', 'editor.addNextOccurrence'),
      command('Select All Occurrences', 'editor.selectAllOccurrences')
    ]
  },
  {
    title: 'View',
    role: null,
    items: [
      command('Command Palette…', 'general.commandPalette'),
      SEPARATOR,
      command('Left Sidebar', 'view.toggleSidebar'),
      command('Right Sidebar', 'view.toggleRightSidebar'),
      command('Files', 'view.files'),
      command('Search', 'view.search'),
      command('Git', 'view.sourceControl'),
      command('Scripts', 'view.scripts'),
      SEPARATOR,
      command('Bottom Panel', 'view.toggleTerminal'),
      command('Terminal', 'terminal.toggle'),
      SEPARATOR,
      command('Split Editor Left', 'editor.splitLeft'),
      command('Split Editor Right', 'editor.splitRight'),
      SEPARATOR,
      command('Zoom In', 'view.zoomIn'),
      command('Zoom Out', 'view.zoomOut'),
      command('Actual Size', 'view.resetZoom'),
      SEPARATOR,
      native('fullscreen'),
      ...DEBUG_ITEMS
    ]
  },
  {
    title: 'Go',
    role: null,
    items: [
      command('Back', 'view.back'),
      command('Forward', 'view.forward'),
      SEPARATOR,
      command('Go to File…', 'editor.quickOpen'),
      {
        kind: 'submenu',
        title: 'Go to Thread',
        items: Array.from({ length: THREAD_JUMP_COUNT }, (_, index) =>
          command(`Thread ${index + 1}`, `thread.jump${index + 1}`)
        )
      },
      SEPARATOR,
      command('Previous Tab', 'editor.previousTab'),
      command('Next Tab', 'editor.nextTab')
    ]
  },
  {
    title: 'Thread',
    role: null,
    items: [
      command('New Thread', 'thread.new'),
      SEPARATOR,
      command('Send Message', 'thread.send'),
      command('Stop', 'thread.stop'),
      command('Choose Model…', 'thread.modelPicker'),
      command('Dictation', 'thread.dictate'),
      SEPARATOR,
      command('Close Split', 'thread.closeSplit')
    ]
  },
  {
    title: 'Terminal',
    role: null,
    items: [
      command('New Terminal', 'terminal.new'),
      command('Toggle Terminal', 'terminal.toggle'),
      command('Split Terminal', 'terminal.split'),
      SEPARATOR,
      command('Kill Terminal', 'terminal.kill'),
      SEPARATOR,
      command('Previous Terminal', 'terminal.previous'),
      command('Next Terminal', 'terminal.next')
    ]
  },
  {
    title: 'Window',
    role: 'window',
    items: [
      native('minimize'),
      native('zoom'),
      SEPARATOR,
      command('Open Simulator…', 'simulators.open'),
      SEPARATOR,
      native('bringAllToFront')
    ]
  },
  {
    title: 'Help',
    role: 'help',
    items: [
      command('Keyboard Shortcuts', 'general.keyboardShortcuts'),
      command('Report an Issue…', 'general.reportIssue')
    ]
  }
]

// Keys the native items and the app menu already hold; a command bound to one shows no keys in the menu.
export const NATIVE_COMBOS: ReadonlyArray<string> = [
  'Meta+KeyQ',
  'Meta+KeyH',
  'Alt+Meta+KeyH',
  'Meta+KeyZ',
  'Shift+Meta+KeyZ',
  'Meta+KeyX',
  'Meta+KeyC',
  'Meta+KeyV',
  'Meta+KeyA',
  'Meta+KeyM',
  'Ctrl+Meta+KeyF',
  ...(import.meta.env.DEV ? ['Shift+Meta+KeyR', 'Alt+Meta+KeyI'] : [])
]

// `key` and the legacy `keyCode` of each named key on a US layout; xterm and CodeMirror still read `keyCode`.
export const KEY_EVENT_VALUES: Record<string, { key: string; keyCode: number }> = {
  Enter: { key: 'Enter', keyCode: 13 },
  Escape: { key: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', keyCode: 46 },
  Tab: { key: 'Tab', keyCode: 9 },
  Space: { key: ' ', keyCode: 32 },
  ArrowUp: { key: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', keyCode: 36 },
  End: { key: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', keyCode: 34 },
  Comma: { key: ',', keyCode: 188 },
  Period: { key: '.', keyCode: 190 },
  Slash: { key: '/', keyCode: 191 },
  Backslash: { key: '\\', keyCode: 220 },
  Semicolon: { key: ';', keyCode: 186 },
  Quote: { key: "'", keyCode: 222 },
  BracketLeft: { key: '[', keyCode: 219 },
  BracketRight: { key: ']', keyCode: 221 },
  Minus: { key: '-', keyCode: 189 },
  Equal: { key: '=', keyCode: 187 },
  Backquote: { key: '`', keyCode: 192 }
}
