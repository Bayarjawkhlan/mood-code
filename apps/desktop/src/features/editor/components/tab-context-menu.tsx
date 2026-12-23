import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { ContextMenu, ContextMenuContent, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { openHistory } from '@/features/git-editor/history'
import { useGitEditor } from '@/features/git-editor/store'
import { CommandMenuItem } from '@/features/shortcuts/components/command-menu-item'
import { useEditor } from '../store'
import { hasAny, isPinned, isPreview } from '../tabs'
import type { DocumentTab, EditorTab, TabRef } from '../types'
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
    return group?.tabs.filter((item) => !hasAny(item, state.dirty) && !isPinned(item)).length ?? 0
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
        {tab.kind === 'excerpts' ? null : <FileItems tab={tab} tabRef={ref} />}
      </ContextMenuContent>
    </ContextMenu>
  )
}

const FileItems = ({ tab, tabRef: ref }: { tab: DocumentTab; tabRef: TabRef }) => {
  const isBlamed = useGitEditor((state) => state.blamed.has(tab.path))
  const setBlamed = useGitEditor((state) => state.setBlamed)
  const setComparing = useGitEditor((state) => state.setComparing)

  return (
    <>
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
      <CommandMenuItem command='editor.fileHistory' onSelect={() => void openHistory(tab.path, null)}>
        <Trans>File History</Trans>
      </CommandMenuItem>
      <CommandMenuItem command='editor.compareWith' onSelect={() => setComparing(tab.path)}>
        <Trans>Compare With…</Trans>
      </CommandMenuItem>
      {tab.kind === 'file' ? (
        <CommandMenuItem command='editor.toggleBlame' onSelect={() => setBlamed(tab.path, !isBlamed)}>
          {isBlamed ? <Trans>Hide Blame</Trans> : <Trans>Blame File</Trans>}
        </CommandMenuItem>
      ) : null}
      <ContextMenuSeparator />
      <CommandMenuItem command='editor.splitLeft' onSelect={() => splitTab(ref, 'left')}>
        <Trans>Split Left</Trans>
      </CommandMenuItem>
      <CommandMenuItem command='editor.splitRight' onSelect={() => splitTab(ref, 'right')}>
        <Trans>Split Right</Trans>
      </CommandMenuItem>
    </>
  )
}
