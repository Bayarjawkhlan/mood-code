import { isInside, relativeTo } from '@/features/files/paths'
import type { ReplacePick, SearchFile } from '@/lib/ipc'
import type { ResultRow, ResultsView, TickState, Ticks, Unticked } from './types'

const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0))

const offOf = (file: SearchFile, ticks: Ticks): Unticked['off'] => {
  if (file.locked) return 'all'
  const entry = ticks[file.path]
  if (!entry) return file.caution ? 'all' : []
  if (entry.version === file.version || entry.off === 'all' || entry.off.length === 0) return entry.off
  // The places of its matches moved, so what was unticked can no longer be told apart. Nothing is replaced by mistake.
  return 'all'
}

export const isTicked = (file: SearchFile, index: number, ticks: Ticks) => {
  const off = offOf(file, ticks)
  return off !== 'all' && !off.includes(index)
}

export const tickedIn = (file: SearchFile, ticks: Ticks) => {
  const off = offOf(file, ticks)
  return off === 'all' ? 0 : file.count - off.length
}

export const tickState = (files: ReadonlyArray<SearchFile>, ticks: Ticks): TickState => {
  let ticked = 0
  let count = 0
  for (const file of files) {
    if (file.locked) continue
    ticked += tickedIn(file, ticks)
    count += file.count
  }
  return ticked === 0 ? 'off' : ticked === count ? 'on' : 'some'
}

export const withFilesTicked = (files: ReadonlyArray<SearchFile>, ticks: Ticks, isOn: boolean): Ticks => ({
  ...ticks,
  ...Object.fromEntries(files.map((file) => [file.path, { version: file.version, off: isOn ? [] : 'all' } as const]))
})

export const withMatchTicked = (file: SearchFile, index: number, ticks: Ticks, isOn: boolean): Ticks => {
  const off = offOf(file, ticks)
  const others = off === 'all' ? Array.from({ length: file.count }, (_, at) => at) : off
  const next = isOn ? others.filter((at) => at !== index) : [...others, index]
  return {
    ...ticks,
    [file.path]: { version: file.version, off: next.length === file.count ? 'all' : next }
  }
}

export const picksOf = (files: ReadonlyArray<SearchFile>, ticks: Ticks): Array<ReplacePick> =>
  files.flatMap((file) => {
    const off = offOf(file, ticks)
    return off === 'all' ? [] : [{ path: file.path, version: file.version, skip: [...off] }]
  })

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// A folder's own files come after its subfolders, as in the file tree.
const byPath = (a: SearchFile, b: SearchFile) => {
  const left = a.path.split('/')
  const right = b.path.split('/')
  const shared = Math.min(left.length, right.length)
  for (let at = 0; at < shared; at++) {
    if (left[at] === right[at]) continue
    const [isLeftFile, isRightFile] = [at === left.length - 1, at === right.length - 1]
    if (isLeftFile !== isRightFile) return isLeftFile ? 1 : -1
    return compare((left[at] ?? '').toLowerCase(), (right[at] ?? '').toLowerCase()) || compare(a.path, b.path)
  }
  return left.length - right.length
}

export const sortedFiles = (files: ReadonlyArray<SearchFile>) => [...files].sort(byPath)

type Folder = { path: string; folders: Map<string, Folder>; files: Array<SearchFile>; count: number }

const newFolder = (path: string): Folder => ({ path, folders: new Map(), files: [], count: 0 })

const folderTree = (root: string, files: ReadonlyArray<SearchFile>) => {
  const top = newFolder(root)
  for (const file of files) {
    const parts = isInside(root, file.path) ? relativeTo(root, file.path).split('/').slice(0, -1) : []
    let folder = top
    folder.count += file.count
    for (const part of parts) {
      const next = folder.folders.get(part) ?? newFolder(`${folder.path}/${part}`)
      folder.folders.set(part, next)
      next.count += file.count
      folder = next
    }
    folder.files.push(file)
  }
  return top
}

export const buildRows = (
  root: string,
  files: ReadonlyArray<SearchFile>,
  view: ResultsView,
  collapsed: ReadonlySet<string>
): Array<ResultRow> => {
  const rows: Array<ResultRow> = []
  const addFile = (file: SearchFile, depth: number) => {
    const isCollapsed = collapsed.has(file.path)
    rows.push({ kind: 'file', id: file.path, file, depth, isCollapsed })
    if (isCollapsed) return
    file.matches.forEach((match, index) =>
      rows.push({ kind: 'match', id: `${file.path}:${index}`, file, match, index, depth: depth + 1 })
    )
  }
  if (view === 'list') {
    for (const file of files) addFile(file, 0)
    return rows
  }
  const addFolder = (folder: Folder, depth: number, prefix: string) => {
    for (const [name, child] of folder.folders) {
      const [only] = child.folders.values()
      const label = `${prefix}${name}`
      // A chain of folders with nothing beside them is one row, so a deep path does not use up the width.
      if (only && child.folders.size === 1 && child.files.length === 0) {
        addFolder(child, depth, `${label}/`)
        continue
      }
      const isCollapsed = collapsed.has(child.path)
      const { path, count } = child
      rows.push({ kind: 'folder', id: path, path, name: label, depth, count, isCollapsed })
      if (!isCollapsed) addFolder(child, depth + 1, '')
    }
    for (const file of folder.files) addFile(file, depth)
  }
  addFolder(folderTree(root, files), 0, '')
  return rows
}

export const filesUnder = (folder: string, files: ReadonlyArray<SearchFile>) =>
  files.filter((file) => isInside(folder, file.path))

// `found` is what a new look at `paths` gave; a path among them that it does not name has no match any more.
export const withRefreshed = (
  files: ReadonlyArray<SearchFile>,
  paths: ReadonlyArray<string>,
  found: ReadonlyArray<SearchFile>
) => {
  const looked = new Set(paths)
  const isLooked = (path: string) => {
    for (let at = path; at !== ''; at = parentOf(at)) if (looked.has(at)) return true
    return false
  }
  return [...files.filter((file) => !isLooked(file.path)), ...found]
}

// Commas inside braces belong to the pattern: `*.{ts,tsx}` is one.
export const splitGlobs = (text: string) => {
  const globs = ['']
  let depth = 0
  for (const letter of text) {
    if (letter === ',' && depth === 0) {
      globs.push('')
      continue
    }
    if (letter === '{') depth++
    if (letter === '}') depth = Math.max(depth - 1, 0)
    globs.push(`${globs.pop() ?? ''}${letter}`)
  }
  return globs.map((glob) => glob.trim()).filter(Boolean)
}
