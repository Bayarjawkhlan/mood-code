import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { ContextMenu, ContextMenuContent, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { CommandMenuItem } from '@/features/shortcuts/components/command-menu-item'
import { useEditor } from '../store'
import { isPinned, isPreview } from '../tabs'
import type { EditorTab } from '../types'
import {
  closeAll,
  closeOthers,
  closeSaved,
  closeTab,
  copyPath,
  copyRelativePath,
  revealTab,
  splitTab,
  togglePinned
} from '../utils'

type TabContextMenuProps = { groupId: string; tab: EditorTab; children: ReactNode }

export const TabContextMenu = ({ groupId, tab, children }: TabContextMenuProps) => {
  const savedCount = useEditor((state) => {
    const group = state.groups.find((item) => item.id === groupId)
    return group?.tabs.filter((item) => !state.dirty[item.id] && !isPinned(item)).length ?? 0
  })
  // Pinned tabs stay when several close at once.
  const closableCount = useEditor(
    (state) => state.groups.find((group) => group.id === groupId)?.tabs.filter((item) => !isPinned(item)).length ?? 0
  )
  const keepTab = useEditor((state) => state.keepTab)

  const ref = { groupId, tabId: tab.id }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className='min-w-60'>
        <CommandMenuItem command='editor.closeTab' onSelect={() => closeTab(ref)}>
          <Trans>Close</Trans>
        </CommandMenuItem>
        <CommandMenuItem
          command='editor.closeOthers'
          disabled={closableCount < (isPinned(tab) ? 1 : 2)}
          onSelect={() => closeOthers(ref)}
        >
          <Trans>Close Others</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='editor.closeSaved' disabled={savedCount === 0} onSelect={() => closeSaved(groupId)}>
          <Trans>Close Saved</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='editor.closeAll' disabled={closableCount === 0} onSelect={() => closeAll(groupId)}>
          <Trans>Close All</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        {isPreview(tab) ? (
          <CommandMenuItem command='editor.keepTab' onSelect={() => keepTab(ref)}>
            <Trans>Keep Open</Trans>
          </CommandMenuItem>
        ) : null}
        <CommandMenuItem command='editor.togglePinned' onSelect={() => togglePinned(tab, ref)}>
          {isPinned(tab) ? <Trans>Unpin</Trans> : <Trans>Pin</Trans>}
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
