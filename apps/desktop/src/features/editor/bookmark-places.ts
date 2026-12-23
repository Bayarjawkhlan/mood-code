import type { ChangeSet, Text } from '@codemirror/state'

// The text finds the line again in a file that changed while it was closed.
export type Bookmark = { line: number; text: string }

const MAX_TEXT = 200
const MAX_AWAY = 2000

export const textAt = (doc: Text, line: number) => doc.line(line).text.trim().slice(0, MAX_TEXT)

export const bookmarkAt = (doc: Text, line: number): Bookmark => ({ line, text: textAt(doc, line) })

const tidied = (bookmarks: ReadonlyArray<Bookmark>) =>
  bookmarks.toSorted((a, b) => a.line - b.line).filter((bookmark, index, all) => bookmark.line !== all[index - 1]?.line)

const isSame = (a: ReadonlyArray<Bookmark>, b: ReadonlyArray<Bookmark>) =>
  a.length === b.length && a.every(({ line, text }, index) => line === b[index]?.line && text === b[index].text)

const nearestLine = (doc: Text, { line, text }: Bookmark) => {
  for (let away = 0; away <= MAX_AWAY; away++)
    for (const at of [line - away, line + away]) if (at >= 1 && at <= doc.lines && textAt(doc, at) === text) return at
  return null
}

export const settled = (bookmarks: ReadonlyArray<Bookmark>, doc: Text) => {
  const next = tidied(
    bookmarks.map((bookmark) =>
      bookmarkAt(doc, (bookmark.text ? nearestLine(doc, bookmark) : null) ?? Math.min(bookmark.line, doc.lines))
    )
  )
  return isSame(bookmarks, next) ? bookmarks : next
}

// Where a line went that sorting or moving wrote again somewhere else.
const rewrittenAt = (changes: ChangeSet, after: Text, text: string) => {
  let found: number | null = null
  if (!text) return found
  changes.iterChanges((_fromA, _toA, fromB, toB) => {
    if (found !== null || fromB === toB) return
    const last = after.lineAt(toB).number
    for (let line = after.lineAt(fromB).number; line <= last && found === null; line++)
      if (textAt(after, line) === text) found = line
  })
  return found
}

export const followed = (bookmarks: ReadonlyArray<Bookmark>, changes: ChangeSet, before: Text, after: Text) => {
  const next = bookmarks.flatMap((bookmark) => {
    const line = before.line(Math.min(bookmark.line, before.lines))
    const at = after.lineAt(changes.mapPos(line.from, 1)).number
    if (textAt(after, at) === bookmark.text) return [{ ...bookmark, line: at }]
    const moved = rewrittenAt(changes, after, bookmark.text)
    if (moved !== null) return [{ ...bookmark, line: moved }]
    let isGone = false
    changes.iterChanges((fromA, toA, fromB, toB) => {
      const hasBreak = fromA < line.from || toA > line.to
      if (fromA <= line.from && toA >= line.to && hasBreak && fromB === toB) isGone = true
    })
    return isGone ? [] : [bookmarkAt(after, at)]
  })
  const placed = tidied(next)
  return isSame(bookmarks, placed) ? bookmarks : placed
}

export const nextBookmark = (bookmarks: ReadonlyArray<Bookmark>, line: number, step: 1 | -1) =>
  step === 1
    ? (bookmarks.find((bookmark) => bookmark.line > line) ?? bookmarks[0])
    : (bookmarks.findLast((bookmark) => bookmark.line < line) ?? bookmarks.at(-1))
