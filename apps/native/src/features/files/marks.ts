import type { GitChangeKind } from '@mood-code/protocol'

export type FileMarks = { files: ReadonlyMap<string, GitChangeKind>; folders: ReadonlySet<string> }

export function fileMarks(changes: readonly { path: string; change: GitChangeKind }[]): FileMarks {
  const folders = new Set<string>()
  for (const { path } of changes) {
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) {
      const folder = path.slice(0, at)
      if (folders.has(folder)) break
      folders.add(folder)
    }
  }
  return { files: new Map(changes.map(({ path, change }) => [path, change])), folders }
}
