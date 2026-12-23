// Lines count from 0. `base` is the line of `|||||||`, which only some merge styles write.
export type Conflict = {
  start: number
  base: number | null
  middle: number
  end: number
  ours: string
  theirs: string
}

export type Keep = 'ours' | 'theirs' | 'both'

const SIZE = 7

const labelOf = (line: string, sign: string) => {
  if (!line.startsWith(sign.repeat(SIZE))) return null
  const rest = line.slice(SIZE)
  return rest === '' || rest.startsWith(' ') ? rest.trim() : null
}

// Only markers in their whole order count, so a heading underlined with `=======` is none.
export const parseConflicts = (lines: Iterable<string>): Array<Conflict> => {
  const conflicts: Array<Conflict> = []
  let open: { start: number; ours: string; base: number | null; middle: number | null } | null = null
  let at = -1
  for (const line of lines) {
    at++
    const first = line[0]
    if (first !== '<' && first !== '|' && first !== '=' && first !== '>') continue
    const ours = labelOf(line, '<')
    if (ours !== null) {
      open = { start: at, ours, base: null, middle: null }
      continue
    }
    if (!open) continue
    if (open.middle === null) {
      if (open.base === null && labelOf(line, '|') !== null) open.base = at
      else if (line === '='.repeat(SIZE)) open.middle = at
      continue
    }
    const theirs = labelOf(line, '>')
    if (theirs === null) continue
    conflicts.push({ start: open.start, base: open.base, middle: open.middle, end: at, ours: open.ours, theirs })
    open = null
  }
  return conflicts
}

export const keptLines = (lines: ReadonlyArray<string>, { start, base, middle, end }: Conflict, keep: Keep) => {
  const ours = lines.slice(start + 1, base ?? middle)
  const theirs = lines.slice(middle + 1, end)
  switch (keep) {
    case 'ours':
      return ours
    case 'theirs':
      return theirs
    case 'both':
      return [...ours, ...theirs]
  }
}

// The conflict to go to from a line, around the ends.
export const nextConflict = (conflicts: ReadonlyArray<Conflict>, line: number, step: 1 | -1) =>
  step === 1
    ? (conflicts.find(({ start }) => start > line) ?? null)
    : (conflicts.findLast(({ start, end }) => start < line && end < line) ?? null)
