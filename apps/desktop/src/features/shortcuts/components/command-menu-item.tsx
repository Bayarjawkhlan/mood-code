import type { ComponentProps } from 'react'
import { ContextMenuItem, ContextMenuShortcut } from '@/components/ui/context-menu'
import { useCommandKeys } from '../store'
import { formatCombo } from '../utils'

type CommandMenuItemProps = ComponentProps<typeof ContextMenuItem> & { command: string }

export const CommandMenuItem = ({ command, children, ...props }: CommandMenuItemProps) => {
  const combo = useCommandKeys(command)

  return (
    <ContextMenuItem {...props}>
      {children}
      {combo ? <ContextMenuShortcut>{formatCombo(combo)}</ContextMenuShortcut> : null}
    </ContextMenuItem>
  )
}
