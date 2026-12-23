import type { ComponentType, ReactNode } from 'react'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useJobDialogs } from '../dialogs'

type ItemProps = {
  variant?: 'default' | 'destructive'
  disabled?: boolean
  onSelect?: () => void
  children?: ReactNode
}

type MenuParts = {
  Item: ComponentType<ItemProps>
  Separator: ComponentType
  Sub: ComponentType<{ children?: ReactNode }>
  SubTrigger: ComponentType<{ children?: ReactNode }>
  SubContent: ComponentType<{ children?: ReactNode }>
}

export type MenuKind = 'dropdown' | 'context'

// Radix does not let a dropdown and a right-click menu share their items.
export const MENU_PARTS: Record<MenuKind, MenuParts> = {
  dropdown: {
    Item: DropdownMenuItem,
    Separator: DropdownMenuSeparator,
    Sub: DropdownMenuSub,
    SubTrigger: DropdownMenuSubTrigger,
    SubContent: DropdownMenuSubContent
  },
  context: {
    Item: ContextMenuItem,
    Separator: ContextMenuSeparator,
    Sub: ContextMenuSub,
    SubTrigger: ContextMenuSubTrigger,
    SubContent: ContextMenuSubContent
  }
}

// A question that a menu item opened has the focus already.
export const leaveFocusToAsk = (event: Event) => {
  if (useJobDialogs.getState().ask !== null) event.preventDefault()
}
