import { ChangeSet, Text } from '@codemirror/state'
import { lineChanges } from '@/features/editor/merge'
import { CONTEXT_LINES } from './constants'
import type { Excerpt, Excerpts, FileLines, Lines } from './types'

type Range = { from: number; to: number }

type Edit = { from: number; to: number; insert: Text }

// What a change does to the view: `changes` for its text, `excerpts` once they are in.
export type Reshaped = { changes: ChangeSet; excerpts: Excerpts }

const lengthOf = ({ list }: Excerpts) => list.at(-1)?.end ?? 0

const wholeLines = (doc: Text, { from, to }: Range): Range => ({ from: doc.lineAt(from).from, to: doc.lineAt(to).to })

const lineRange = (doc: Text, { first, last }: Lines): Range => {
  const line = (number: number) => doc.line(Math.min(Math.max(number, 1), doc.lines))
  return { from: line(first).from, to: line(last).to }
}

// Past the line break after the first one, the next lies on the very next line.
const isTouching = (before: Range, after: Range) => after.from <= before.to + 1

const joined = (ranges: ReadonlyArray<Range>) => {
  const groups: Array<Range & { first: number; last: number }> = []
  ranges.forEach(({ from, to }, index) => {
    const last = groups.at(-1)
    if (last && isTouching(last, { from, to })) Object.assign(last, { to: Math.max(last.to, to), last: index })
    else groups.push({ from, to, first: index, last: index })
  })
  return groups
}

const textOf = ({ docs }: Pick<Excerpts, 'docs'>, list: ReadonlyArray<Pick<Excerpt, 'path' | 'from' | 'to'>>) =>
  Text.of(
    list.length === 0 ? [''] : list.flatMap(({ path, from, to }) => docs.get(path)?.slice(from, to).toJSON() ?? [''])
  )

type Cut = Excerpts & { text: Text; hidden: number }

export const cutExcerpts = (
  docs: ReadonlyMap<string, Text>,
  files: ReadonlyArray<FileLines>,
  limit: number,
  context = CONTEXT_LINES
): Cut => {
  const list: Array<Excerpt> = []
  const shown = new Map<string, Text>()
  let hidden = 0
  let at = 0
  for (const { path, lines } of files) {
    const doc = docs.get(path)
    if (!doc || shown.has(path)) continue
    const ranges = lines.map(({ first, last }) => lineRange(doc, { first: first - context, last: last + context }))
    const groups = joined(ranges.toSorted((a, b) => a.from - b.from))
    for (const { from, to, first, last } of groups) {
      if (list.length >= limit) {
        hidden += last - first + 1
        continue
      }
      const end = at + to - from
      list.push({ path, from, to, at, end })
      shown.set(path, doc)
      at = end + 1
    }
  }
  return { docs: shown, list, text: textOf({ docs }, list), hidden }
}

export const indexAt = (list: ReadonlyArray<Excerpt>, pos: number) => {
  let [low, high] = [0, list.length - 1]
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if ((list[middle]?.at ?? 0) <= pos) low = middle
    else high = middle - 1
  }
  return low
}

export const excerptAt = (list: ReadonlyArray<Excerpt>, pos: number) => list[indexAt(list, pos)]

export type Edited = { excerpts: Excerpts; byFile: ReadonlyMap<string, ChangeSet> }

// For a change that lies inside the excerpts, however many of them it touches.
export const edited = ({ docs, list }: Excerpts, changes: ChangeSet): Edited => {
  const edits = new Map<string, Array<Edit>>()
  changes.iterChanges((fromA, toA, _fromB, _toB, insert) => {
    const excerpt = excerptAt(list, fromA)
    if (!excerpt) return
    const { path, from, at } = excerpt
    edits.set(path, [...(edits.get(path) ?? []), { from: from + fromA - at, to: from + toA - at, insert }])
  })
  const byFile = new Map<string, ChangeSet>()
  const next = new Map(docs)
  for (const [path, own] of edits) {
    const doc = docs.get(path)
    if (!doc) continue
    const set = ChangeSet.of(own, doc.length)
    byFile.set(path, set)
    next.set(path, set.apply(doc))
  }
  const moved = list.map(({ path, from, to, at, end }) => ({
    path,
    from: byFile.get(path)?.mapPos(from, -1) ?? from,
    to: byFile.get(path)?.mapPos(to, 1) ?? to,
    at: changes.mapPos(at, -1),
    end: changes.mapPos(end, 1)
  }))
  return { excerpts: { docs: next, list: moved }, byFile }
}

// `edits` holds the change of an excerpt where it is known; the others are compared with their new text.
const reshape = (
  excerpts: Excerpts,
  path: string,
  after: Text,
  ranges: ReadonlyArray<Range>,
  edits: ReadonlyArray<ReadonlyArray<Edit> | null>
): Reshaped => {
  const own = excerpts.list.filter((excerpt) => excerpt.path === path)
  const specs: Array<{ from: number; to: number; insert: string | Text }> = []
  const groups = joined(ranges).flatMap(({ from, to, first, last }) => {
    const [head, tail] = [own[first], own[last]]
    if (!head || !tail) return []
    const known = first === last ? edits[first] : null
    if (known) specs.push(...known)
    else
      for (const change of lineChanges(textOf(excerpts, own.slice(first, last + 1)), after.slice(from, to)))
        specs.push({ from: head.at + change.from, to: head.at + change.to, insert: change.insert })
    return [{ from, to, head, tail }]
  })
  const changes = ChangeSet.of(specs, lengthOf(excerpts))
  const place = (from: number, to: number) => ({ at: changes.mapPos(from, -1), end: changes.mapPos(to, 1) })
  const byHead = new Map(
    groups.map(({ from, to, head, tail }) => [head, { path, from, to, ...place(head.at, tail.end) }])
  )
  const list = excerpts.list.flatMap((excerpt) => {
    if (excerpt.path !== path) return [{ ...excerpt, ...place(excerpt.at, excerpt.end) }]
    return byHead.get(excerpt) ?? []
  })
  return { changes, excerpts: { docs: new Map(excerpts.docs).set(path, after), list } }
}

// For a change of a whole file, wherever it was made.
export const received = (excerpts: Excerpts, path: string, changes: ChangeSet, after: Text): Reshaped => {
  const own = excerpts.list.filter((excerpt) => excerpt.path === path)
  const moved = own.map(({ from, to }) => ({ from: changes.mapPos(from, -1), to: changes.mapPos(to, 1) }))
  const ranges = moved.map((range) => wholeLines(after, range))
  const edits = own.map(({ from, to, at }, index): Array<Edit> | null => {
    const inside: Array<Edit> = []
    let isInside = ranges[index]?.from === moved[index]?.from && ranges[index]?.to === moved[index]?.to
    changes.iterChanges((fromA, toA, _fromB, _toB, insert) => {
      if (toA < from || fromA > to) return
      if (fromA < from || toA > to) isInside = false
      else inside.push({ from: at + fromA - from, to: at + toA - from, insert })
    })
    return isInside ? inside : null
  })
  return reshape(excerpts, path, after, ranges, edits)
}

export const receivedAll = (excerpts: Excerpts, byFile: ReadonlyMap<string, ChangeSet>): Reshaped => {
  let result: Reshaped = { changes: ChangeSet.empty(lengthOf(excerpts)), excerpts }
  for (const [path, changes] of byFile) {
    const doc = result.excerpts.docs.get(path)
    if (!doc) continue
    const next = received(result.excerpts, path, changes, changes.apply(doc))
    result = { changes: result.changes.compose(next.changes), excerpts: next.excerpts }
  }
  return result
}

export const widened = (excerpts: Excerpts, index: number, above: number, below: number): Reshaped | null => {
  const target = excerpts.list[index]
  const doc = target && excerpts.docs.get(target.path)
  if (!target || !doc) return null
  const own = excerpts.list.filter((excerpt) => excerpt.path === target.path)
  const ranges = own.map((excerpt) =>
    excerpt === target
      ? lineRange(doc, { first: doc.lineAt(excerpt.from).number - above, last: doc.lineAt(excerpt.to).number + below })
      : excerpt
  )
  return reshape(
    excerpts,
    target.path,
    doc,
    ranges,
    ranges.map(() => null)
  )
}

export const renamed = ({ docs, list }: Excerpts, from: string, to: string): Excerpts => ({
  docs: new Map([...docs].map(([path, doc]) => [path === from ? to : path, doc])),
  list: list.map((excerpt) => (excerpt.path === from ? { ...excerpt, path: to } : excerpt))
})

export type Piece = { from: number; to: number; insert: Text | string }

// The parts of a change that lie in excerpts and may be made. What it inserts goes into the first of them.
export const piecesOf = (
  list: ReadonlyArray<Excerpt>,
  { from, to, insert }: Piece,
  canEdit: (path: string) => boolean
): Array<Piece> => {
  const pieces: Array<Piece> = []
  for (let index = indexAt(list, from); index < list.length; index++) {
    const excerpt = list[index]
    if (!excerpt || excerpt.at > to) break
    if (!canEdit(excerpt.path) || excerpt.end < from) continue
    const isFirst = pieces.length === 0
    pieces.push({
      from: Math.max(from, excerpt.at),
      to: Math.min(to, excerpt.end),
      insert: isFirst ? insert : ''
    })
  }
  return pieces
}

export const linesOf = ({ docs }: Excerpts, { path, from, to }: Excerpt) => {
  const doc = docs.get(path)
  return { first: doc?.lineAt(from).number ?? 1, last: doc?.lineAt(to).number ?? 1, total: doc?.lines ?? 1 }
}

export type FilePlace = { path: string; line: number; column: number }

export const filePlace = ({ docs, list }: Excerpts, pos: number): FilePlace | null => {
  const excerpt = excerptAt(list, pos)
  const doc = excerpt && docs.get(excerpt.path)
  if (!excerpt || !doc) return null
  const own = excerpt.from + Math.min(pos, excerpt.end) - excerpt.at
  const line = doc.lineAt(own)
  return { path: excerpt.path, line: line.number, column: own - line.from }
}

export const viewPos = ({ list }: Excerpts, path: string, pos: number) => {
  const excerpt = list.find((item) => item.path === path && item.from <= pos && pos <= item.to)
  return excerpt ? excerpt.at + pos - excerpt.from : null
}
