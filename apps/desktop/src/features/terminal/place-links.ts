import type { IBufferRange, ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { revealInFile } from '@/features/editor/buffers'
import { isRemotePath } from '@/features/environments/mirror'
import { listDirAt } from '@/features/environments/utils'
import { parentFolder } from '@/features/files/paths'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { placesIn, remotePaths } from './places'
import type { OutputPlace } from './places'

const MAX_ROWS = 40
const MAX_PLACES = 30

type Cell = { x: number; y: number }

// A line the terminal wrapped, as one text, with the cell each of its characters stands in.
const wrappedLine = (term: Terminal, row: number) => {
  const buffer = term.buffer.active
  let first = row
  while (first > 0 && row - first < MAX_ROWS && buffer.getLine(first)?.isWrapped) first--
  let text = ''
  const cells: Array<Cell> = []
  for (let y = first; y - first < 2 * MAX_ROWS; y++) {
    const line = buffer.getLine(y)
    if (!line || (y > first && !line.isWrapped)) break
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)
      // The second half of a wide character.
      if (!cell || cell.getWidth() === 0) continue
      const chars = cell.getChars() || ' '
      text += chars
      cells.push(...Array.from({ length: chars.length }, () => ({ x: x + 1, y: y + 1 })))
    }
  }
  return { text, cells }
}

const rangeOf = (cells: ReadonlyArray<Cell>, { index, length }: OutputPlace): IBufferRange | null => {
  const [start, end] = [cells[index], cells[index + length - 1]]
  return start && end ? { start, end } : null
}

const localFile = async (folders: ReadonlyArray<string>, paths: ReadonlyArray<string>) => {
  for (const folder of folders) {
    const found = await ipc.fsResolvePaths(folder, [...paths])
    const file = found.find((item) => item !== null && !item.isDir)
    if (file) return file.path
  }
  return null
}

const remoteFile = async (root: string, folders: ReadonlyArray<string>, paths: ReadonlyArray<string>) => {
  const there = useWorkspace.getState().projects.find((project) => project.path === root)?.remotePath
  if (there === undefined) return null
  for (const path of remotePaths({ root, there }, folders, paths)) {
    const entries = await listDirAt(parentFolder(path)).catch(() => [])
    if (entries.some((entry) => entry.path === path && !entry.isDir)) return path
  }
  return null
}

// `folders` are those the shell was in, the latest first: output above can come from an earlier one.
export const placeLinks = (term: Terminal, root: string, folders: () => ReadonlyArray<string>): ILinkProvider => {
  const linkOf = async (place: OutputPlace, cells: ReadonlyArray<Cell>): Promise<Array<ILink>> => {
    const range = rangeOf(cells, place)
    if (!range) return []
    const file = isRemotePath(root)
      ? await remoteFile(root, folders(), place.paths)
      : await localFile(folders(), place.paths)
    if (file === null) return []
    const activate = () => {
      // Letting go of a selection is no click.
      if (term.hasSelection()) return
      revealInFile(file, { line: place.line, column: Math.max(place.column - 1, 0), length: 0 }, { isPreview: true })
    }
    return [{ range, text: `${file}:${place.line}`, activate }]
  }

  return {
    provideLinks: (row, callback) => {
      const { text, cells } = wrappedLine(term, row - 1)
      const places = placesIn(text).slice(0, MAX_PLACES)
      if (places.length === 0) {
        callback(undefined)
        return
      }
      Promise.all(places.map((place) => linkOf(place, cells))).then(
        (links) => callback(links.flat()),
        (error: unknown) => {
          console.error('Could not look for files in the output', error)
          callback(undefined)
        }
      )
    }
  }
}
