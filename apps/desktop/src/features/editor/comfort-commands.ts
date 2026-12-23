import { foldAll, unfoldAll } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { sayAt } from '@/features/language-server/extensions'
import { registerCommands, useShortcuts } from '@/features/shortcuts/store'
import type { Command } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { followed } from './bookmark-places'
import { bookmarksOf, canHaveBookmarks, goToBookmark, toggleBookmark } from './bookmarks'
import { onDocChange } from './buffers'
import { changeCase } from './change-case'
import { foldToLevel } from './fold-levels'
import { joinLines, sortLinesDown, sortLinesUp, uniqueLines } from './line-commands'
import { shrinkSelection } from './selection-steps'
import { useEditor } from './store'
import { transpose } from './transpose'
import { viewOf } from './view'

const FOLD_LEVELS = 7

onDocChange((path, changes, after, before) => {
  const bookmarks = bookmarksOf(path)
  if (bookmarks.length > 0) useEditor.getState().setBookmarks(path, followed(bookmarks, changes, before, after))
})

const textCommand = (
  id: string,
  title: MessageDescriptor,
  combo: string | null,
  run: (view: EditorView) => boolean
): Command => ({
  id,
  title,
  category: 'Editor',
  defaultKeys: combo === null ? null : keys(combo),
  when: 'editor',
  unless: 'field',
  run: ({ target }) => {
    const view = viewOf(target)
    if (!view || view.composing) return
    view.focus()
    run(view)
  }
})

const noBookmarksHere = (view: EditorView) => {
  sayAt(view, view.state.selection.main.head, t`Bookmarks are set in the file, not in its changes`)
  return false
}

const setBookmark = (view: EditorView) => toggleBookmark(view) || noBookmarksHere(view)

const bookmarkStep = (step: 1 | -1) => (view: EditorView) => {
  if (!canHaveBookmarks(view)) return noBookmarksHere(view)
  const isFound = goToBookmark(step)(view)
  if (!isFound) sayAt(view, view.state.selection.main.head, t`No bookmarks in this file`)
  return isFound
}

registerCommands([
  textCommand('editor.shrinkSelection', msg`Shrink selection`, 'Ctrl+Shift+Meta+ArrowLeft', shrinkSelection),
  textCommand('editor.joinLines', msg`Join lines`, 'Ctrl+KeyJ', joinLines),
  textCommand('editor.sortLinesAscending', msg`Sort lines from A to Z`, null, sortLinesUp),
  textCommand('editor.sortLinesDescending', msg`Sort lines from Z to A`, null, sortLinesDown),
  textCommand('editor.uniqueLines', msg`Remove repeated lines`, null, uniqueLines),
  textCommand('editor.upperCase', msg`Change to UPPER CASE`, null, changeCase('upper')),
  textCommand('editor.lowerCase', msg`Change to lower case`, null, changeCase('lower')),
  textCommand('editor.titleCase', msg`Change to Title Case`, null, changeCase('title')),
  textCommand('editor.camelCase', msg`Change to camelCase`, null, changeCase('camel')),
  textCommand('editor.snakeCase', msg`Change to snake_case`, null, changeCase('snake')),
  textCommand('editor.kebabCase', msg`Change to kebab-case`, null, changeCase('kebab')),
  textCommand('editor.transpose', msg`Swap the characters around the cursor`, 'Ctrl+KeyT', transpose),
  textCommand('editor.foldAll', msg`Fold all`, 'Meta+KeyK Meta+Digit0', foldAll),
  textCommand('editor.unfoldAll', msg`Unfold all`, 'Meta+KeyK Meta+KeyJ', unfoldAll),
  ...Array.from({ length: FOLD_LEVELS }, (_, index) => index + 1).map((level) =>
    textCommand(
      `editor.foldLevel${level}`,
      msg`Fold level ${level}`,
      `Meta+KeyK Meta+Digit${level}`,
      foldToLevel(level)
    )
  ),
  textCommand('editor.toggleBookmark', msg`Set or remove a bookmark`, 'Alt+Meta+KeyK', setBookmark),
  textCommand('editor.nextBookmark', msg`Go to next bookmark`, 'Alt+Meta+KeyL', bookmarkStep(1)),
  textCommand('editor.previousBookmark', msg`Go to previous bookmark`, 'Alt+Meta+KeyJ', bookmarkStep(-1)),
  {
    id: 'editor.bookmarks',
    title: msg`Show bookmarks`,
    category: 'General',
    defaultKeys: null,
    when: 'always',
    run: () => {
      useShortcuts.getState().setPaletteOpen(false)
      useEditor.getState().setBookmarksOpen(true)
    }
  }
])
