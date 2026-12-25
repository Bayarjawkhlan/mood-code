import type { FileSearchHit, FileSearchMatch } from '@mood-code/protocol'

export type FileRow =
  | { type: 'file'; id: string; file: FileSearchHit; open: boolean }
  | { type: 'match'; id: string; path: string; match: FileSearchMatch }
  | { type: 'rest'; id: string; count: number }

export function fileRows(files: readonly FileSearchHit[], folded: ReadonlySet<string>): FileRow[] {
  return files.flatMap((file): FileRow[] => {
    const { path, matches, count } = file
    const open = !folded.has(path)
    if (!open) return [{ type: 'file', id: path, file, open }]
    const rest = count - matches.length
    return [
      { type: 'file', id: path, file, open },
      ...matches.map((match): FileRow => ({
        type: 'match',
        id: `${path}:${match.line}:${match.column}`,
        path,
        match
      })),
      ...(rest > 0 ? [{ type: 'rest', id: `${path}:rest`, count: rest } as const] : [])
    ]
  })
}

const BEFORE_CHARS = 36

// A row shows two lines, so a match far into a long line would be cut off with its start.
export function shortBefore(before: string) {
  const text = before.trimStart()
  return text.length > BEFORE_CHARS ? `…${text.slice(-BEFORE_CHARS)}` : text
}
