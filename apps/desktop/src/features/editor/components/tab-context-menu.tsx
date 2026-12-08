import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { ContextMenu, ContextMenuContent, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { CommandMenuItem } from '@/features/shortcuts/components/command-menu-item'
import { useEditor } from '../store'
import type { EditorTab } from '../types'
import { closeAll, closeOthers, closeSaved, closeTab, copyPath, copyRelativePath, revealTab, splitTab } from '../utils'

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
      <ContextMenuContent className='min-w-60'>
        <CommandMenuItem command='editor.closeTab' onSelect={() => closeTab(ref)}>
          <Trans>Close</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='editor.closeOthers' disabled={tabCount < 2} onSelect={() => closeOthers(ref)}>
          <Trans>Close Others</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='editor.closeSaved' disabled={savedCount === 0} onSelect={() => closeSaved(groupId)}>
          <Trans>Close Saved</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='editor.closeAll' onSelect={() => closeAll(groupId)}>
          <Trans>Close All</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='editor.copyPath' onSelect={() => copyPath(tab)}>
          <Trans>Copy Path</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='editor.copyRelativePath' onSelect={() => copyRelativePath(tab)}>
          <Trans>Copy Relative Path</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='editor.revealInFinder' onSelect={() => revealTab(tab)}>
          <Trans>Reveal in Finder</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='editor.splitLeft' onSelect={() => splitTab(ref, 'left')}>
          <Trans>Split Left</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='editor.splitRight' onSelect={() => splitTab(ref, 'right')}>
          <Trans>Split Right</Trans>
        </CommandMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
