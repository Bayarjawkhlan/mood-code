import type { MessageDescriptor } from '@lingui/core'
import type { KeyCombo } from '@/features/shortcuts/types'
import type { NativeMenuItem, TopMenu } from '@/lib/ipc'

export type MenuItemDef =
  | { kind: 'command'; title: MessageDescriptor; command: string }
  // One item for a key several commands share by context (⌘W); it runs the one focus picks, like the key does.
  | { kind: 'byFocus'; title: MessageDescriptor; commands: ReadonlyArray<string> }
  | { kind: 'native'; item: NativeMenuItem }
  | { kind: 'separator' }
  | { kind: 'submenu'; title: MessageDescriptor; items: ReadonlyArray<MenuItemDef> }

export type MenuDef = { title: MessageDescriptor; role: TopMenu['role']; items: ReadonlyArray<MenuItemDef> }

export type MenuAction =
  | { kind: 'keys'; combo: KeyCombo; commandIds: ReadonlyArray<string> }
  | { kind: 'run'; commandIds: ReadonlyArray<string> }
