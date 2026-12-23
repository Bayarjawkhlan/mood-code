import { isRemotePath } from '@/features/environments/mirror'
import { ipc } from '@/lib/ipc'
import type { FindQuery, OpenText, ReplacePick, SearchFile, SearchQuery } from '@/lib/ipc'

export const localBackend = {
  search: (id: number, root: string, query: SearchQuery, texts: Array<OpenText>, onFile: (file: SearchFile) => void) =>
    ipc.searchStart(id, root, query, texts, onFile),
  cancel: (id: number) => ipc.searchCancel(id),
  replace: (
    id: number,
    root: string,
    query: FindQuery,
    picks: Array<ReplacePick>,
    texts: Array<OpenText>,
    onProgress: (written: number) => void
  ) => ipc.replaceStart(id, root, query, picks, texts, onProgress),
  preview: (_root: string, query: FindQuery, pick: ReplacePick, texts: Array<OpenText>) =>
    ipc.replacePreview(query, pick, texts),
  undo: (_root: string, id: string, texts: Array<OpenText>) => ipc.editsUndo(id, texts),
  recent: (root: string) => ipc.editsRecent(root)
}

export type SearchBackend = typeof localBackend

export const backendOf = (root: string): SearchBackend => {
  if (isRemotePath(root)) throw new Error('No search there yet')
  return localBackend
}
