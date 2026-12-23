import type { ChangeDesc } from '@codemirror/state'

// Start and end of every match, flat and in order, as the engine sends them.
export type Marks = ReadonlyArray<number>

const startOf = (marks: Marks, at: number) => marks[at * 2] ?? 0

const endOf = (marks: Marks, at: number) => marks[at * 2 + 1] ?? 0

export const countOf = (marks: Marks) => marks.length / 2

export const markAt = (marks: Marks, at: number) => ({ from: startOf(marks, at), to: endOf(marks, at) })

// The first match that starts at `pos` or later; the count when there is none.
export const firstFrom = (marks: Marks, pos: number) => {
  let low = 0
  let high = countOf(marks)
  while (low < high) {
    const middle = (low + high) >> 1
    if (startOf(marks, middle) < pos) low = middle + 1
    else high = middle
  }
  return low
}

export const indexOfMark = (marks: Marks, from: number, to: number) => {
  const count = countOf(marks)
  for (let at = firstFrom(marks, from); at < count && startOf(marks, at) === from; at++) {
    if (endOf(marks, at) === to) return at
  }
  return -1
}

// Where a step from the selection goes, around the end of the text; -1 without matches.
export const stepFrom = (marks: Marks, from: number, to: number, step: 1 | -1) => {
  const count = countOf(marks)
  if (count === 0) return -1
  const current = indexOfMark(marks, from, to)
  if (current !== -1) return (current + step + count) % count
  if (step === 1) return firstFrom(marks, to) % count
  return (firstFrom(marks, from) - 1 + count) % count
}

// Keeps marks in place until the engine has looked at the new text.
export const mappedMarks = (marks: Marks, changes: ChangeDesc): Marks => {
  const mapped: Array<number> = []
  for (let at = 0; at < countOf(marks); at++) {
    const { from, to } = markAt(marks, at)
    const start = changes.mapPos(from, 1)
    const end = changes.mapPos(to, -1)
    if (end > start || (from === to && end === start)) mapped.push(start, end)
  }
  return mapped
}
