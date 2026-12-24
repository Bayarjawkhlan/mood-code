import { joinPath } from '@/features/files/paths'
import type { GitConflictFile, GitConflicts } from '@/lib/ipc'

// Lines count from 0. `base` is the line of `|||||||`, which only some merge styles write.
export type Conflict = {
  start: number
  base: number | null
  middle: number
  end: number
  ours: string
  theirs: string
  // With two `=======` lines nobody can tell which one parts the sides.
  isUnclear: boolean
}

export type Keep = 'ours' | 'theirs' | 'both'

// Git's own, unless `.gitattributes` asks for another one.
const MARKER_SIZE = 7

const labelOf = (line: string, marker: string) => {
  if (!line.startsWith(marker)) return null
  const rest = line.slice(marker.length)
  return rest === '' || rest.startsWith(' ') ? rest.trim() : null
}

// Only markers in their whole order count, so a heading underlined with `=======` is none. `hasLoose` says that a first or
// last line of a conflict stands alone, as after an edit by hand.
export const scanConflicts = (
  lines: Iterable<string>,
  size = MARKER_SIZE
): { conflicts: Array<Conflict>; hasLoose: boolean } => {
  const [upper, base, middle, lower] = ['<'.repeat(size), '|'.repeat(size), '='.repeat(size), '>'.repeat(size)]
  const conflicts: Array<Conflict> = []
  let open: (Pick<Conflict, 'start' | 'ours' | 'base' | 'isUnclear'> & { middle: number | null }) | null = null
  let [at, ends] = [-1, 0]
  for (const line of lines) {
    at++
    const first = line[0]
    if (first !== '<' && first !== '|' && first !== '=' && first !== '>') continue
    const [ours, theirs] = [labelOf(line, upper), labelOf(line, lower)]
    if (ours !== null || theirs !== null) ends++
    if (ours !== null) {
      open = { start: at, ours, base: null, middle: null, isUnclear: false }
      continue
    }
    if (!open) continue
    const isMiddle = line === middle
    if (open.middle === null) {
      if (open.base === null && labelOf(line, base) !== null) open.base = at
      else if (isMiddle) open.middle = at
      continue
    }
    if (isMiddle) open.isUnclear = true
    if (theirs === null) continue
    conflicts.push({ ...open, middle: open.middle, end: at, theirs })
    open = null
  }
  return { conflicts, hasLoose: ends !== conflicts.length * 2 }
}

export const parseConflicts = (lines: Iterable<string>, size?: number) => scanConflicts(lines, size).conflicts

export const markerSizeOf = (known: (GitConflicts & { root: string }) | null, path: string) =>
  known?.files.find((file) => joinPath(known.root, file.path) === path)?.markerSize ?? MARKER_SIZE

export type Seen = { count: number; hasLoose: boolean }

export const leftIn = (file: GitConflictFile, seen: Seen | undefined): number | null => {
  const { count, hasLoose } = seen ?? { count: file.count, hasLoose: file.hasMarkers }
  return count === null ? null : count || (hasLoose ? 1 : 0)
}

// Staging says a file is solved. Text that could not be read may still hold markers.
export const isOpenOnDisk = ({ kind, count, hasMarkers, isBinary, isOnDisk }: GitConflictFile) =>
  hasMarkers || (kind === 'bothChanged' && isOnDisk && !isBinary && count === null)

export const canKeep = (file: GitConflictFile, left: number | null) =>
  file.isOnDisk && (file.kind !== 'bothChanged' || file.isBinary || left === 0)

export const canDelete = (file: GitConflictFile) => file.kind !== 'bothChanged' || !file.isOnDisk

// Git writes HEAD for the side that is checked out, which in a rebase is the other branch.
export const sideName = (label: string, side: string | null | undefined) =>
  label === 'HEAD' || label === '' ? (side ?? '') : label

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

export const nextConflict = (conflicts: ReadonlyArray<Conflict>, line: number, step: 1 | -1) =>
  step === 1
    ? (conflicts.find(({ start }) => start > line) ?? null)
    : (conflicts.findLast(({ start, end }) => start < line && end < line) ?? null)
