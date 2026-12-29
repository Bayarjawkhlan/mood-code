import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { GO_PAGES } from '@/features/shell/constants'
import { THREAD_JUMP_COUNT } from '@/features/shortcuts/constants'
import type { NativeMenuItem } from '@/lib/ipc'
import type { MenuDef, MenuItemDef } from './types'

const command = (title: MessageDescriptor, commandId: string): MenuItemDef => ({
  kind: 'command',
  title,
  command: commandId
})

const native = (item: NativeMenuItem): MenuItemDef => ({ kind: 'native', item })

const SEPARATOR: MenuItemDef = { kind: 'separator' }

// macOS shows these English labels when none is sent, whatever the app's language.
export const NATIVE_TITLES: Partial<Record<NativeMenuItem, MessageDescriptor>> = {
  undo: msg`Undo`,
  redo: msg`Redo`,
  cut: msg`Cut`,
  copy: msg`Copy`,
  paste: msg`Paste`,
  selectAll: msg`Select All`,
  minimize: msg`Minimize`,
  zoom: msg`Zoom`,
  fullscreen: msg`Toggle Full Screen`,
  bringAllToFront: msg`Bring All to Front`
}

// Rust only builds these in debug builds.
const DEBUG_ITEMS: ReadonlyArray<MenuItemDef> = import.meta.env.DEV
  ? [SEPARATOR, native('reload'), native('devtools')]
  : []

export const APP_MENU_ITEMS: ReadonlyArray<MenuItemDef> = [
  command(msg`Check for Updates…`, 'general.checkForUpdates'),
  SEPARATOR,
  command(msg`Settings…`, 'general.settings')
]

export const MENUS: ReadonlyArray<MenuDef> = [
  {
    title: msg`File`,
    role: null,
    items: [
      command(msg`New Thread`, 'thread.new'),
      command(msg`New Thread Without Project`, 'thread.newWithoutProject'),
      command(msg`Add Project…`, 'general.addProject'),
      command(msg`New Automation…`, 'schedules.new'),
      command(msg`Install Skill from Link…`, 'skills.installFromLink'),
      SEPARATOR,
      command(msg`Save`, 'editor.save'),
      command(msg`Reopen Closed Tab`, 'editor.reopenClosedTab'),
      SEPARATOR,
      { kind: 'byFocus', title: msg`Close`, commands: ['editor.closeTab', 'terminal.kill', 'thread.closeSplit'] },
      command(msg`Close Others`, 'editor.closeOthers'),
      command(msg`Close Saved`, 'editor.closeSaved'),
      command(msg`Close All`, 'editor.closeAll'),
      command(msg`Close Window`, 'general.closeWindow'),
      SEPARATOR,
      command(msg`Copy Path`, 'editor.copyPath'),
      command(msg`Copy Relative Path`, 'editor.copyRelativePath'),
      command(msg`Reveal in Finder`, 'editor.revealInFinder')
    ]
  },
  {
    title: msg`Edit`,
    role: null,
    items: [
      native('undo'),
      native('redo'),
      SEPARATOR,
      native('cut'),
      native('copy'),
      native('paste'),
      SEPARATOR,
      { kind: 'byFocus', title: msg`Find`, commands: ['editor.find', 'thread.find'] },
      command(msg`Replace`, 'editor.replace'),
      command(msg`Find Next`, 'editor.findNext'),
      command(msg`Find Previous`, 'editor.findPrevious'),
      SEPARATOR,
      command(msg`Find in Files`, 'view.search'),
      command(msg`Replace in Files`, 'view.replace'),
      SEPARATOR,
      command(msg`Format Document`, 'editor.format')
    ]
  },
  {
    title: msg`Selection`,
    role: null,
    items: [
      native('selectAll'),
      command(msg`Expand Selection`, 'editor.expandSelection'),
      SEPARATOR,
      command(msg`Copy Line Up`, 'editor.copyLineUp'),
      command(msg`Copy Line Down`, 'editor.copyLineDown'),
      command(msg`Move Line Up`, 'editor.moveLineUp'),
      command(msg`Move Line Down`, 'editor.moveLineDown'),
      SEPARATOR,
      command(msg`Add Next Occurrence`, 'editor.addNextOccurrence'),
      command(msg`Select All Occurrences`, 'editor.selectAllOccurrences')
    ]
  },
  {
    title: msg`View`,
    role: null,
    items: [
      command(msg`Command Palette…`, 'general.commandPalette'),
      SEPARATOR,
      command(msg`Left Sidebar`, 'view.toggleSidebar'),
      command(msg`Open IDE Window`, 'view.openIdeWindow'),
      command(msg`Bottom Panel`, 'view.toggleTerminal'),
      command(msg`Right Sidebar`, 'view.toggleRightSidebar'),
      command(msg`Files`, 'view.files'),
      command(msg`Search`, 'view.search'),
      command(msg`Outline`, 'view.outline'),
      command(msg`Problems`, 'view.problems'),
      command(msg`Git`, 'view.sourceControl'),
      command(msg`Scripts`, 'view.scripts'),
      command(msg`Move IDE Sidebar to Other Side`, 'view.moveSidebar'),
      SEPARATOR,
      command(msg`Terminal`, 'terminal.toggle'),
      SEPARATOR,
      command(msg`Split Editor Left`, 'editor.splitLeft'),
      command(msg`Split Editor Right`, 'editor.splitRight'),
      SEPARATOR,
      command(msg`Zoom In`, 'view.zoomIn'),
      command(msg`Zoom Out`, 'view.zoomOut'),
      command(msg`Actual Size`, 'view.resetZoom'),
      SEPARATOR,
      native('fullscreen'),
      ...DEBUG_ITEMS
    ]
  },
  {
    title: msg`Go`,
    role: null,
    items: [
      ...GO_PAGES.map((page) => command(page.label, page.command)),
      SEPARATOR,
      { kind: 'byFocus', title: msg`Back`, commands: ['editor.goBack', 'view.back'] },
      { kind: 'byFocus', title: msg`Forward`, commands: ['editor.goForward', 'view.forward'] },
      SEPARATOR,
      command(msg`Go to File…`, 'editor.quickOpen'),
      command(msg`Go to Symbol in File…`, 'editor.goToSymbol'),
      command(msg`Go to Symbol in Project…`, 'editor.goToProjectSymbol'),
      command(msg`Go to Definition`, 'editor.goToDefinition'),
      command(msg`Go to Type Definition`, 'editor.goToTypeDefinition'),
      command(msg`Peek Definition`, 'editor.peekDefinition'),
      command(msg`Find All References`, 'editor.findReferences'),
      command(msg`Find Implementations`, 'editor.findImplementations'),
      {
        kind: 'submenu',
        title: msg`Go to Thread`,
        items: Array.from({ length: THREAD_JUMP_COUNT }, (_, index) => index + 1).map((position) =>
          command(msg`Thread ${position}`, `thread.jump${position}`)
        )
      },
      SEPARATOR,
      command(msg`Previous Tab`, 'editor.previousTab'),
      command(msg`Next Tab`, 'editor.nextTab')
    ]
  },
  {
    title: msg`Thread`,
    role: null,
    items: [
      command(msg`New Thread`, 'thread.new'),
      SEPARATOR,
      command(msg`Send Message`, 'thread.send'),
      command(msg`Stop`, 'thread.stop'),
      command(msg`Choose Model…`, 'thread.modelPicker'),
      command(msg`Dictation`, 'thread.dictate'),
      SEPARATOR,
      command(msg`Mark as Unread`, 'thread.markUnread'),
      command(msg`Mark as Read`, 'thread.markRead'),
      SEPARATOR,
      command(msg`Open in New Split…`, 'thread.openInSplit'),
      command(msg`Close Split`, 'thread.closeSplit')
    ]
  },
  {
    title: msg`Terminal`,
    role: null,
    items: [
      command(msg`New Terminal`, 'terminal.new'),
      command(msg`Toggle Terminal`, 'terminal.toggle'),
      command(msg`Split Terminal`, 'terminal.split'),
      SEPARATOR,
      command(msg`Kill Terminal`, 'terminal.kill'),
      SEPARATOR,
      command(msg`Previous Terminal`, 'terminal.previous'),
      command(msg`Next Terminal`, 'terminal.next')
    ]
  },
  {
    title: msg`Window`,
    role: 'window',
    items: [
      native('minimize'),
      native('zoom'),
      SEPARATOR,
      command(msg`Open Simulator…`, 'simulators.open'),
      command(msg`Phone Access…`, 'remote.phoneAccess'),
      SEPARATOR,
      native('bringAllToFront')
    ]
  },
  {
    title: msg`Help`,
    role: 'help',
    items: [
      command(msg`Open Setup`, 'general.openSetup'),
      command(msg`Take the Tour`, 'general.openTour'),
      command(msg`Keyboard Shortcuts`, 'general.keyboardShortcuts'),
      command(msg`Report an Issue…`, 'general.reportIssue')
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
