import type { EditorView } from '@codemirror/view'
import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { historyAt, revertAt, showLineCommit, stageAt } from '@/features/git-editor/commands'
import { useGitEditor } from '@/features/git-editor/store'
import { canGoToDefinition, goToDefinitionAtCursor } from '@/features/language-server/extensions'
import { peekAtCursor } from '@/features/navigation/peek'
import { findImplementations, findReferences, findTypeDefinition } from '@/features/navigation/places-list'
import { CommandMenuItem } from '@/features/shortcuts/components/command-menu-item'
import { copySelection, formatActiveTab, pasteClipboard } from '../utils'

type EditorContextMenuProps = { path: string; viewRef: RefObject<EditorView | null>; children: ReactNode }

export const EditorContextMenu = ({ path, viewRef, children }: EditorContextMenuProps) => {
  const isInGit = useGitEditor((state) => state.bases[path]?.type === 'known')
  const setComparing = useGitEditor((state) => state.setComparing)

  const [menu, setMenu] = useState({ hasDefinition: false, hasSelection: false, isReadOnly: false })

  // As in VS Code, a right-click outside the selection moves the cursor there first.
  const handleContextMenu = (event: MouseEvent) => {
    const view = viewRef.current
    if (!view) return
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
    const isInSelection = view.state.selection.ranges.some(
      (range) => pos !== null && !range.empty && range.from <= pos && pos <= range.to
    )
    if (pos !== null && !isInSelection) view.dispatch({ selection: { anchor: pos } })
    setMenu({
      hasDefinition: canGoToDefinition(view),
      hasSelection: view.state.selection.ranges.some((range) => !range.empty),
      isReadOnly: view.state.readOnly
    })
  }

  const withView = (action: (view: EditorView) => void) => () => {
    const view = viewRef.current
    if (view) action(view)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenu={handleContextMenu}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className='min-w-56'>
        <CommandMenuItem
          command='editor.goToDefinition'
          disabled={!menu.hasDefinition}
          onSelect={withView(goToDefinitionAtCursor)}
        >
          <Trans>Go to Definition</Trans>
        </CommandMenuItem>
        <CommandMenuItem
          command='editor.peekDefinition'
          disabled={!menu.hasDefinition}
          onSelect={withView(peekAtCursor)}
        >
          <Trans>Peek Definition</Trans>
        </CommandMenuItem>
        <CommandMenuItem
          command='editor.goToTypeDefinition'
          disabled={!menu.hasDefinition}
          onSelect={withView(findTypeDefinition)}
        >
          <Trans>Go to Type Definition</Trans>
        </CommandMenuItem>
        <CommandMenuItem
          command='editor.findReferences'
          disabled={!menu.hasDefinition}
          onSelect={withView(findReferences)}
        >
          <Trans>Find All References</Trans>
        </CommandMenuItem>
        <CommandMenuItem
          command='editor.findImplementations'
          disabled={!menu.hasDefinition}
          onSelect={withView(findImplementations)}
        >
          <Trans>Find Implementations</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        {isInGit ? (
          <>
            <CommandMenuItem command='editor.stageChange' onSelect={withView(stageAt)}>
              {menu.hasSelection ? <Trans>Stage Selected Lines</Trans> : <Trans>Stage Change</Trans>}
            </CommandMenuItem>
            <CommandMenuItem command='editor.revertChange' disabled={menu.isReadOnly} onSelect={withView(revertAt)}>
              {menu.hasSelection ? <Trans>Revert Selected Lines</Trans> : <Trans>Revert Change</Trans>}
            </CommandMenuItem>
            <CommandMenuItem command='editor.fileHistory' onSelect={withView(historyAt)}>
              {menu.hasSelection ? <Trans>History of Selected Lines</Trans> : <Trans>File History</Trans>}
            </CommandMenuItem>
            <CommandMenuItem command='editor.showLineCommit' onSelect={withView((view) => void showLineCommit(view))}>
              <Trans>Commit of This Line</Trans>
            </CommandMenuItem>
            <CommandMenuItem command='editor.compareWith' onSelect={() => setComparing(path)}>
              <Trans>Compare With…</Trans>
            </CommandMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        <ContextMenuItem
          disabled={!menu.hasSelection || menu.isReadOnly}
          onSelect={withView((view) => copySelection(view, true))}
        >
          <Trans>Cut</Trans>
          <ContextMenuShortcut>⌘X</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={!menu.hasSelection} onSelect={withView((view) => copySelection(view, false))}>
          <Trans>Copy</Trans>
          <ContextMenuShortcut>⌘C</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuItem disabled={menu.isReadOnly} onSelect={withView(pasteClipboard)}>
          <Trans>Paste</Trans>
          <ContextMenuShortcut>⌘V</ContextMenuShortcut>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='editor.format' disabled={menu.isReadOnly} onSelect={formatActiveTab}>
          <Trans>Format Document</Trans>
        </CommandMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
