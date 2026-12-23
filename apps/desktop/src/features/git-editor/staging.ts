import { lineHunks } from '@/features/editor/merge'
import type { Hunk } from '@/features/editor/merge'
import type { Lines, Picked } from './lines'

// `hunks` are the changes from `head` to `shown` the user saw. `index` is the same array as `head` when nothing is staged.
export type Texts = { head: Lines; index: Lines; shown: Lines; hunks: ReadonlyArray<Hunk> }

// One line of both texts together: `old` or `shown` is null where the other text has nothing there.
type Row = { text: string; old: number | null; shown: number | null }

// The rows of a change, from `from` to `to`.
type Span = { from: number; to: number }

// Lines that are only in the index, neither committed nor on screen. They stand before the row `at`, in place of the
// rows `from` to `to`.
type Extra = Span & { at: number; text: string }

// Which rows the index has. Everything about staging is read from this one alignment, because separate comparisons
// may match repeated lines differently.
type Aligned = { rows: ReadonlyArray<Row>; changes: ReadonlyArray<Span>; has: Array<boolean>; extras: Array<Extra> }

// As many lines on both sides are taken for changed one by one; otherwise the new ones come after the old ones.
const rowsOf = (head: Lines, shown: Lines, hunks: ReadonlyArray<Hunk>) => {
  const rows: Array<Row> = []
  const changes: Array<Span> = []
  let [old, now] = [0, 0]
  const both = (until: number) => {
    while (old < until) rows.push({ text: head[old] ?? '', old: old++, shown: now++ })
  }
  for (const { fromA, toA, fromB, toB } of hunks) {
    both(fromA)
    const from = rows.length
    const takeOld = () => rows.push({ text: head[old] ?? '', old: old++, shown: null })
    const takeShown = () => rows.push({ text: shown[now] ?? '', old: null, shown: now++ })
    if (toA - fromA === toB - fromB) {
      while (old < toA) {
        takeOld()
        takeShown()
      }
    } else {
      while (old < toA) takeOld()
      while (now < toB) takeShown()
    }
    changes.push({ from, to: rows.length })
  }
  both(head.length)
  return { rows, changes }
}

// How the index may have got as far as `at` in its lines, with the first `count` of `taken` from the last change. Ties go
// to the path with the lower `rank`.
type Path = {
  at: number
  mixed: number
  staged: number
  rank: number
  taken: ReadonlyArray<number>
  count: number
  before: Path | null
}

const MAX_PATHS = 64
const MAX_MIXED_ROWS = 2000

const isBetter = (one: Path, two: Path) =>
  one.mixed !== two.mixed
    ? one.mixed < two.mixed
    : one.staged !== two.staged
      ? one.staged > two.staged
      : one.rank < two.rank

// Finds an index made of whole changes, or else of some of their lines: as few half staged changes as possible, then
// as many staged ones, then the first ones. That way the change staged a moment ago is found again.
const exactly = (index: Lines, { rows, changes }: Pick<Aligned, 'rows' | 'changes'>, canMix: boolean) => {
  let paths: Array<Path> = [{ at: 0, mixed: 0, staged: 0, rank: 0, taken: [], count: 0, before: null }]
  const runs = (path: Path, from: number, to: number) => {
    for (let row = from; row < to; row++) if (index[path.at + row - from] !== rows[row]?.text) return false
    return true
  }
  const past = (from: number, to: number) => {
    paths = paths.filter((path) => runs(path, from, to)).map((path) => ({ ...path, at: path.at + to - from }))
  }
  let done = 0
  for (const { from, to } of changes) {
    past(done, from)
    done = to
    if (paths.length === 0 || paths.length > MAX_PATHS || (canMix && to - from > MAX_MIXED_ROWS)) return null
    const span = Array.from({ length: to - from }, (_, at) => from + at)
    const [olds, news] = [
      span.filter((row) => rows[row]?.shown === null),
      span.filter((row) => rows[row]?.old === null)
    ]
    const found = new Map<number, Path>()
    let rank = 0
    const offer = (before: Path, taken: ReadonlyArray<number>, kind: 'staged' | 'not' | 'mixed') => {
      const path = {
        at: before.at + taken.length,
        mixed: before.mixed + (kind === 'mixed' ? 1 : 0),
        staged: before.staged + (kind === 'staged' ? 1 : 0),
        rank: rank++,
        taken,
        count: taken.length,
        before
      }
      const known = found.get(path.at)
      if (!known || isBetter(path, known)) found.set(path.at, path)
    }
    const stands = (path: Path, taken: ReadonlyArray<number>) =>
      taken.every((row, at) => index[path.at + at] === rows[row]?.text)
    for (const path of paths) {
      if (stands(path, news)) offer(path, news, 'staged')
      if (stands(path, olds)) offer(path, olds, 'not')
      if (!canMix) continue
      const taken: Array<number> = []
      offer(path, taken, 'mixed')
      for (const row of span) {
        if (index[path.at + taken.length] !== rows[row]?.text) continue
        taken.push(row)
        offer(path, taken, 'mixed')
      }
    }
    paths = [...found.values()].sort((one, two) => one.rank - two.rank).map((path, order) => ({ ...path, rank: order }))
  }
  past(done, rows.length)
  const last = paths.find((path) => path.at === index.length)
  if (!last) return null
  const has = rows.map((row) => row.old !== null && row.shown !== null)
  for (let path: Path | null = last; path; path = path.before)
    for (const row of path.taken.slice(0, path.count)) has[row] = true
  return has
}

const align = ({ head, index, shown, hunks }: Texts): Aligned => {
  const { rows, changes } = rowsOf(head, shown, hunks)
  if (index === head) return { rows, changes, has: rows.map((row) => row.old !== null), extras: [] }
  const exact = exactly(index, { rows, changes }, false) ?? exactly(index, { rows, changes }, true)
  if (exact) return { rows, changes, has: exact, extras: [] }
  const has = rows.map(() => true)
  const extras: Array<Extra> = []
  const texts = rows.map((row) => row.text)
  for (const { fromA, toA, fromB, toB } of lineHunks(index, texts)) {
    has.fill(false, fromB, toB)
    const olds: Array<number> = []
    for (let row = fromB; row < toB; row++) if (rows[row]?.old !== null) olds.push(row)
    // One staged version for each committed line stands where that line was.
    const isPaired = olds.length === toA - fromA
    for (let line = fromA; line < toA; line++) {
      const old = isPaired ? olds[line - fromA] : undefined
      const place =
        old === undefined
          ? { at: fromB, from: fromB === toB ? fromB - 1 : fromB, to: fromB === toB ? toB + 1 : toB }
          : { at: old, from: old, to: rows[old + 1]?.old === null ? old + 2 : old + 1 }
      extras.push({ ...place, text: index[line] ?? '' })
    }
  }
  return { rows, changes, has, extras }
}

const textOf = ({ rows, has, extras }: Aligned) => {
  const result: Array<string> = []
  let next = 0
  const addExtras = (row: number) => {
    for (let extra = extras[next]; extra && extra.at <= row; extra = extras[++next]) result.push(extra.text)
  }
  rows.forEach((row, at) => {
    addExtras(at)
    if (has[at]) result.push(row.text)
  })
  addExtras(rows.length)
  return result.join('\n')
}

const isPicked = ({ old, shown }: Row, picked: Picked) =>
  old === null ? shown !== null && picked.shown.has(shown) : shown === null && picked.old.has(old)

// A line both texts have and the index does not.
const isLeftOut = (row: Row | undefined, isThere: boolean | undefined) =>
  row !== undefined && row.old !== null && row.shown !== null && isThere === false

// Brings the picked lines to one side. What the index has in their place or lacks right beside them goes along, since
// nobody can see or pick that.
const settle = (aligned: Aligned, picked: Picked, isStaging: boolean): Aligned => {
  const { rows, changes } = aligned
  const has = [...aligned.has]
  let extras = aligned.extras
  const isHidden = (at: number) => isLeftOut(rows[at], has[at])
  for (const { from, to } of changes) {
    const chosen: Array<number> = []
    for (let row = from; row < to; row++) {
      const one = rows[row]
      if (one && isPicked(one, picked)) chosen.push(row)
    }
    if (chosen.length === 0) continue
    for (const row of chosen) has[row] = (rows[row]?.old === null) === isStaging
    if (chosen.length < to - from) {
      extras = extras.filter((extra) => {
        if (!chosen.some((row) => extra.from <= row && row < extra.to)) return true
        // Its other committed lines come back, or they would be in the index in no version.
        for (let row = extra.from; row < extra.to; row++)
          if (rows[row]?.old !== null && !chosen.includes(row)) has[row] = true
        return false
      })
      continue
    }
    let [first, last] = [from, to]
    while (isHidden(first - 1)) has[--first] = true
    while (isHidden(last)) has[last++] = true
    extras = extras.filter(({ at }) => at < first || at > last)
  }
  return { rows, changes, has, extras }
}

// The new text of the index.
export const stagedText = (texts: Texts, picked: Picked) => textOf(settle(align(texts), picked, true))

export const unstagedText = (texts: Texts, picked: Picked) => textOf(settle(align(texts), picked, false))

export const areStaged = (texts: Texts): Array<boolean> => {
  if (texts.head === texts.index) return texts.hunks.map(() => false)
  const { rows, changes, has, extras } = align(texts)
  return changes.map(({ from, to }) => {
    for (let row = from; row < to; row++) if (has[row] !== (rows[row]?.old === null)) return false
    if (isLeftOut(rows[from - 1], has[from - 1]) || isLeftOut(rows[to], has[to])) return false
    return !extras.some(({ at }) => from <= at && at <= to)
  })
}

export const discardedText = ({ head, shown, hunks }: Omit<Texts, 'index'>, picked: Picked) => {
  const { rows, changes } = rowsOf(head, shown, hunks)
  const has = rows.map((row) => row.shown !== null)
  return textOf(settle({ rows, changes, has, extras: [] }, picked, false))
}
