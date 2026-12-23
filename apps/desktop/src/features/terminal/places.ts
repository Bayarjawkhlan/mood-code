import { isInside, joinPath, relativeTo } from '@/features/files/paths'

export type OutputPlace = {
  index: number
  length: number
  // What the path could be, the likeliest first: brackets before it may belong to it or not.
  paths: ReadonlyArray<string>
  line: number
  column: number
}

const MAX_PATH = 1024

const SUFFIX = /(?::(\d{1,7})(?::(\d{1,6}))?|\((\d{1,7}),\s?(\d{1,6})\))(?![\w/])/g
const PYTHON = /File "([^"]{1,1024})", line (\d{1,7})/g
const WEB = /\bhttps?:\/\/\S+/g
// Nothing before one of these belongs to an unquoted path.
const STOP = /[\s"'`:]/
const QUOTE = /["'`]/
const OPENING = /^[([{<=]/

const pathBefore = (text: string, end: number) => {
  const quote = text[end - 1] ?? ''
  if (QUOTE.test(quote)) {
    const start = text.lastIndexOf(quote, end - 2)
    return start >= 0 && end - start <= MAX_PATH ? { start, path: text.slice(start + 1, end - 1) } : null
  }
  let start = end
  while (start > 0 && end - start < MAX_PATH && !STOP.test(text[start - 1] ?? ' ')) start--
  return start < end ? { start, path: text.slice(start, end) } : null
}

const fromFileUrl = (path: string) => {
  try {
    return decodeURIComponent(path.replace(/^\/\/(?:localhost)?/, ''))
  } catch {
    return path
  }
}

const readings = (path: string) => {
  const paths = [path]
  for (let rest = path; OPENING.test(rest) && rest.length > 1;) {
    rest = rest.slice(1)
    paths.push(rest)
  }
  const value = path.slice(path.lastIndexOf('=') + 1)
  return value === '' || paths.includes(value) ? paths : [...paths, value]
}

// Places in files that a program printed: `src/a.ts:12:5`, `src/a.ts(12,5)` and Python's `File "a.py", line 12`.
export const placesIn = (text: string): Array<OutputPlace> => {
  const places = [...text.matchAll(PYTHON)].map(({ 0: whole, 1: path = '', 2: line, index }) => ({
    index,
    length: whole.length,
    paths: [path],
    line: Number(line),
    column: 1
  }))
  const web = [...text.matchAll(WEB)].map(({ 0: url, index }) => ({ from: index, to: index + url.length }))
  for (const { 0: suffix, 1: line, 2: column, 3: row, 4: rowColumn, index } of text.matchAll(SUFFIX)) {
    if (web.some(({ from, to }) => from <= index && index < to)) continue
    const before = pathBefore(text, index)
    if (!before || /^[\d.,]+$/.test(before.path)) continue
    const isUrl = text.slice(0, before.start).endsWith('file:')
    const start = isUrl ? before.start - 'file:'.length : before.start
    places.push({
      index: start,
      length: index + suffix.length - start,
      paths: isUrl ? [fromFileUrl(before.path)] : readings(before.path),
      line: Number(line ?? row),
      column: Number(column ?? rowColumn ?? 1)
    })
  }
  return places.filter(({ line }) => line > 0)
}

// The folder in a shell's `P;Cwd=` mark, with the bytes of special characters as `\xNN`.
export const folderInMark = (data: string) => {
  const value = /^P;Cwd=([^;]*)/.exec(data)?.[1]
  if (!value) return null
  const encoded = value.replace(/\\x([\da-f]{2})|\\\\|%/gi, (mark, hex?: string) =>
    hex === undefined ? encodeURIComponent(mark.slice(0, 1)) : `%${hex}`
  )
  try {
    return decodeURIComponent(encoded)
  } catch {
    return null
  }
}

const withoutDots = (path: string) => {
  const parts: Array<string> = []
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part !== '.' && part !== '') parts.push(part)
  }
  return `/${parts.join('/')}`
}

// A shell on another computer names its files as that computer does. Here the project in its folder `there` stands under
// `root`, and what is outside of it cannot be opened.
export const remotePaths = (
  { root, there }: { root: string; there: string },
  folders: ReadonlyArray<string>,
  paths: ReadonlyArray<string>
) => {
  const full = folders.flatMap((folder) =>
    paths.map((path) => withoutDots(path.startsWith('/') ? path : `${folder === root ? there : folder}/${path}`))
  )
  return [...new Set(full)]
    .filter((path) => path !== there && isInside(there, path))
    .map((path) => joinPath(root, relativeTo(there, path)))
}
