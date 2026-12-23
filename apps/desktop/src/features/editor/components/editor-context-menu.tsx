import type { EditorView } from '@codemirror/view'
import { Trans } from '@lingui/react/macro'
import { useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { gitView } from '@/features/git-editor/change-marks'
import { historyAt, revertAt, showLineCommit, stageAt } from '@/features/git-editor/commands'
import { useGitEditor } from '@/features/git-editor/store'
import { canGoToDefinition, goToDefinitionAtCursor } from '@/features/language-server/extensions'
import { openQuickFixes, organizeImportsIn } from '@/features/language-server/quick-fix'
import { renameAtCursor } from '@/features/language-server/rename'
import { peekAtCursor } from '@/features/navigation/peek'
import { findImplementations, findReferences, findTypeDefinition } from '@/features/navigation/places-list'
import { CommandMenuItem } from '@/features/shortcuts/components/command-menu-item'
import { copySelection, formatIn, pasteClipboard } from '../utils'
import { viewOf } from '../view'

type Menu = { hasDefinition: boolean; hasSelection: boolean; isReadOnly: boolean; gitPath: string | null }

type EditorContextMenuProps = { children: ReactNode }

export const EditorContextMenu = ({ children }: EditorContextMenuProps) => {
  const setComparing = useGitEditor((state) => state.setComparing)

  // The one clicked in, which can be the editor of a Peek.
  const viewRef = useRef<EditorView | null>(null)
  const [menu, setMenu] = useState<Menu>({
    hasDefinition: false,
    hasSelection: false,
    isReadOnly: false,
    gitPath: null
  })
  const afterCloseRef = useRef<((view: EditorView) => void) | null>(null)

  // As in VS Code, a right-click outside the selection moves the cursor there first.
  const handleContextMenu = (event: MouseEvent) => {
    const view = viewOf(event.target instanceof Element ? event.target : null)
    viewRef.current = view
    if (!view) return
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
    const isInSelection = view.state.selection.ranges.some(
      (range) => pos !== null && !range.empty && range.from <= pos && pos <= range.to
    )
    if (pos !== null && !isInSelection) view.dispatch({ selection: { anchor: pos } })
    const path = view.state.facet(gitView)?.path ?? null
    setMenu({
      hasDefinition: canGoToDefinition(view),
      hasSelection: view.state.selection.ranges.some((range) => !range.empty),
      isReadOnly: view.state.readOnly,
      gitPath: path !== null && useGitEditor.getState().bases[path]?.type === 'known' ? path : null
    })
  }

  const withView = (action: (view: EditorView) => void) => () => {
    const view = viewRef.current
    if (view) action(view)
  }

  // These open a field of their own, which the menu would take the focus from as it closes.
  const afterClose = (action: (view: EditorView) => void) => () => {
    afterCloseRef.current = action
  }

  const handleCloseAutoFocus = (event: Event) => {
    const view = viewRef.current
    const action = afterCloseRef.current
    afterCloseRef.current = null
    if (!view || !action) return
    event.preventDefault()
    view.focus()
    action(view)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild onContextMenu={handleContextMenu}>
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className='min-w-56' onCloseAutoFocus={handleCloseAutoFocus}>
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
        {menu.gitPath !== null ? (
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
            <CommandMenuItem command='editor.compareWith' onSelect={() => setComparing(menu.gitPath)}>
              <Trans>Compare With…</Trans>
            </CommandMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        <CommandMenuItem
          command='editor.renameSymbol'
          disabled={!menu.hasDefinition || menu.isReadOnly}
          onSelect={afterClose(renameAtCursor)}
        >
          <Trans>Rename Symbol</Trans>
        </CommandMenuItem>
        <CommandMenuItem
          command='editor.quickFix'
          disabled={!menu.hasDefinition || menu.isReadOnly}
          onSelect={afterClose(openQuickFixes)}
        >
          <Trans>Quick Fix</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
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
        <CommandMenuItem command='editor.format' disabled={menu.isReadOnly} onSelect={withView(formatIn)}>
          <Trans>Format Document</Trans>
        </CommandMenuItem>
        <CommandMenuItem
          command='editor.organizeImports'
          disabled={!menu.hasDefinition || menu.isReadOnly}
          onSelect={withView(organizeImportsIn)}
        >
          <Trans>Organize Imports</Trans>
        </CommandMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
