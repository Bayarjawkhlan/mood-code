import { EditorSelection, Facet, RangeSet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension, Text } from '@codemirror/state'
import { EditorView, GutterMarker, ViewPlugin, gutterLineClass } from '@codemirror/view'
import { plural, t } from '@lingui/core/macro'
import { bookmarkAt, nextBookmark, settled } from './bookmark-places'
import type { Bookmark } from './bookmark-places'
import { NO_BOOKMARKS, useEditor } from './store'

const bookmarkedFile = Facet.define<string, string | null>({ combine: (values) => values[0] ?? null })

export const bookmarksOf = (path: string) => useEditor.getState().bookmarks[path] ?? NO_BOOKMARKS

export const settleBookmarks = (path: string, doc: Text) => {
  const bookmarks = bookmarksOf(path)
  if (bookmarks.length > 0) useEditor.getState().setBookmarks(path, settled(bookmarks, doc))
}

class BookmarkMarker extends GutterMarker {
  override elementClass = 'cm-bookmark'
}

const marker = new BookmarkMarker()

const shown = StateEffect.define<ReadonlyArray<Bookmark>>()

const markersOf = (doc: Text, bookmarks: ReadonlyArray<Bookmark>) =>
  RangeSet.of(
    bookmarks.filter(({ line }) => line <= doc.lines).map(({ line }) => marker.range(doc.line(line).from)),
    true
  )

const markers = StateField.define<RangeSet<GutterMarker>>({
  create: (state) => markersOf(state.doc, bookmarksOf(state.facet(bookmarkedFile) ?? '')),
  update: (before, transaction) => {
    const next = transaction.effects.find((effect) => effect.is(shown))
    if (next) return markersOf(transaction.state.doc, next.value)
    return transaction.docChanged ? before.map(transaction.changes) : before
  },
  provide: (field) => gutterLineClass.from(field)
})

const isShown = (state: EditorState, bookmarks: ReadonlyArray<Bookmark>) => {
  const lines: Array<number> = []
  state.field(markers).between(0, state.doc.length, (from) => void lines.push(from))
  return (
    lines.length === bookmarks.length &&
    bookmarks.every(({ line }, index) => line <= state.doc.lines && state.doc.line(line).from === lines[index])
  )
}

const followStore = (path: string) =>
  ViewPlugin.define((view) => {
    let isAlive = true
    // A view may not dispatch during its own update or while it is set up.
    const show = () =>
      queueMicrotask(() => {
        const bookmarks = bookmarksOf(path)
        if (isAlive && !isShown(view.state, bookmarks)) view.dispatch({ effects: shown.of(bookmarks) })
      })
    show()
    const stop = useEditor.subscribe((state, previous) => {
      if (state.bookmarks[path] !== previous.bookmarks[path]) show()
    })
    return {
      destroy: () => {
        isAlive = false
        stop()
      }
    }
  })

const ICON =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 14'><path d='M1 0h8a1 1 0 0 1 1 1v13L5 10.5 0 14V1a1 1 0 0 1 1-1z'/></svg>"

const theme = EditorView.baseTheme({
  // In the place of the number, so the gutter has room for one at any length of file.
  '.cm-lineNumbers .cm-gutterElement.cm-bookmark': { position: 'relative', color: 'transparent' },
  '.cm-lineNumbers .cm-gutterElement.cm-bookmark::after': {
    content: '""',
    position: 'absolute',
    right: '4px',
    top: 'calc(50% - 0.45em)',
    width: '0.65em',
    height: '0.9em',
    backgroundColor: 'var(--ring)',
    mask: `url("data:image/svg+xml,${ICON}") center / contain no-repeat`
  }
})

export const canHaveBookmarks = ({ state }: EditorView) => state.facet(bookmarkedFile) !== null

export const bookmarks = (path: string): Extension => [bookmarkedFile.of(path), markers, followStore(path), theme]

const announce = (text: string) => EditorView.announce.of(text)

export const toggleBookmark = (view: EditorView) => {
  const path = view.state.facet(bookmarkedFile)
  if (path === null) return false
  const { doc, selection } = view.state
  const lines = [...new Set(selection.ranges.map((range) => doc.lineAt(range.head).number))]
  const before = bookmarksOf(path)
  const isOn = (line: number) => before.some((bookmark) => bookmark.line === line)
  const added = lines.filter((line) => !isOn(line)).map((line) => bookmarkAt(doc, line))
  const next =
    added.length > 0
      ? [...before, ...added].toSorted((a, b) => a.line - b.line)
      : before.filter(({ line }) => !lines.includes(line))
  useEditor.getState().setBookmarks(path, next)
  const count = Math.abs(next.length - before.length)
  view.dispatch({
    effects: announce(
      added.length > 0
        ? plural(count, { one: '# bookmark added', other: '# bookmarks added' })
        : plural(count, { one: '# bookmark removed', other: '# bookmarks removed' })
    )
  })
  return true
}

export const goToBookmark = (step: 1 | -1) => (view: EditorView) => {
  const path = view.state.facet(bookmarkedFile)
  if (path === null) return false
  const { doc, selection } = view.state
  const target = nextBookmark(bookmarksOf(path), doc.lineAt(selection.main.head).number, step)
  if (!target || target.line > doc.lines) {
    view.dispatch({ effects: announce(t`No bookmarks in this file`) })
    return false
  }
  const { from, text, number } = doc.line(target.line)
  const at = from + text.length - text.trimStart().length
  view.dispatch({
    selection: EditorSelection.cursor(at),
    effects: [EditorView.scrollIntoView(at, { y: 'center' }), announce(t`Line ${number}`)]
  })
  return true
}
