import { Trans } from '@lingui/react/macro'
import type { ComponentProps, ReactNode } from 'react'

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useCommandKeys } from '@/features/shortcuts/store'
import { formatCombo } from '@/features/shortcuts/utils'

import { useEditor } from '../store'
import type { EditorTab } from '../types'
import {
  closeAll,
  closeOthers,
  closeSaved,
  closeTab,
  copyPath,
  copyRelativePath,
  revealTab,
  splitTab
} from '../utils'

type CommandItemProps = ComponentProps<typeof ContextMenuItem> & { command: string }

const CommandItem = ({ command, children, ...props }: CommandItemProps) => {
  const combo = useCommandKeys(command)

  return (
    <ContextMenuItem {...props}>
      {children}
      {combo ? <ContextMenuShortcut>{formatCombo(combo)}</ContextMenuShortcut> : null}
    </ContextMenuItem>
  )
}

type TabContextMenuProps = { groupId: string; tab: EditorTab; children: ReactNode }

export const TabContextMenu = ({ groupId, tab, children }: TabContextMenuProps) => {
  const tabCount = useEditor((state) => state.groups.find((group) => group.id === groupId)?.tabs.length ?? 0)
  const savedCount = useEditor((state) => {
    const group = state.groups.find((item) => item.id === groupId)
    return group?.tabs.filter((item) => !state.dirty[item.id]).length ?? 0
  })

  const ref = { groupId, tabId: tab.id }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="min-w-60">
        <CommandItem command="editor.closeTab" onSelect={() => closeTab(ref)}>
          <Trans>Close</Trans>
        </CommandItem>
        <CommandItem command="editor.closeOthers" disabled={tabCount < 2} onSelect={() => closeOthers(ref)}>
          <Trans>Close Others</Trans>
        </CommandItem>
        <CommandItem command="editor.closeSaved" disabled={savedCount === 0} onSelect={() => closeSaved(groupId)}>
          <Trans>Close Saved</Trans>
        </CommandItem>
        <CommandItem command="editor.closeAll" onSelect={() => closeAll(groupId)}>
          <Trans>Close All</Trans>
        </CommandItem>
        <ContextMenuSeparator />
        <CommandItem command="editor.copyPath" onSelect={() => copyPath(tab)}>
          <Trans>Copy Path</Trans>
        </CommandItem>
        <CommandItem command="editor.copyRelativePath" onSelect={() => copyRelativePath(tab)}>
          <Trans>Copy Relative Path</Trans>
        </CommandItem>
        <ContextMenuSeparator />
        <CommandItem command="editor.revealInFinder" onSelect={() => revealTab(tab)}>
          <Trans>Reveal in Finder</Trans>
        </CommandItem>
        <ContextMenuSeparator />
        <CommandItem command="editor.splitLeft" onSelect={() => splitTab(ref, 'left')}>
          <Trans>Split Left</Trans>
        </CommandItem>
        <CommandItem command="editor.splitRight" onSelect={() => splitTab(ref, 'right')}>
          <Trans>Split Right</Trans>
        </CommandItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
