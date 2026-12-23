import type { ComponentType, ReactNode } from 'react'
import { ContextMenuGroup, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'

type ItemProps = {
  variant?: 'default' | 'destructive'
  disabled?: boolean
  onSelect?: () => void
  children?: ReactNode
}

// The same items sit in a ⋯ dropdown and in a right-click menu, whose Radix parts cannot stand in for each other.
export type MenuParts = {
  Group: ComponentType<{ children?: ReactNode }>
  Item: ComponentType<ItemProps>
  Separator: ComponentType
}

export const DROPDOWN_PARTS: MenuParts = {
  Group: DropdownMenuGroup,
  Item: DropdownMenuItem,
  Separator: DropdownMenuSeparator
}

export const CONTEXT_PARTS: MenuParts = {
  Group: ContextMenuGroup,
  Item: ContextMenuItem,
  Separator: ContextMenuSeparator
}
