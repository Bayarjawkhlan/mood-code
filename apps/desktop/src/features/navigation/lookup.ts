import type { EditorView } from '@codemirror/view'
import { docIdOf } from '@/features/editor/buffers'
import { isRemotePath } from '@/features/environments/mirror'
import { isInside } from '@/features/files/paths'
import type { DefinitionTarget } from '@/features/language-server/types'
import { locationsAt } from '@/features/language-server/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { unsavedIn } from './project-symbols'

// The project or worktree folder a file is in, the innermost one first.
export const folderOf = (path: string) => {
  const { projects, threads, activeProjectKey } = useWorkspace.getState()
  const worktrees = threads.flatMap(({ worktree }) => worktree?.path ?? [])
  const scratch = activeProjectKey?.startsWith('/') ? [activeProjectKey] : []
  return (
    [...projects.map((project) => project.path), ...worktrees, ...scratch]
      .filter((folder) => isInside(folder, path))
      .toSorted((a, b) => b.length - a.length)[0] ?? null
  )
}

export type Origin = { path: string; pos: number; word: string }

export const originAt = (view: EditorView, pos: number): Origin | null => {
  const docId = docIdOf(view)
  if (docId === null) return null
  const word = view.state.wordAt(pos)
  return { path: docId.replace(/^\w+:(?=\/)/, ''), pos, word: word ? view.state.sliceDoc(word.from, word.to) : '' }
}

const declarationsNamed = async (path: string, word: string): Promise<Array<DefinitionTarget>> => {
  const root = folderOf(path)
  if (root === null || !word || isRemotePath(root)) return []
  const { hits } = await ipc.symbolsSearch(root, word, { isExact: true, isFresh: true }, unsavedIn(root))
  const extension = path.slice(path.lastIndexOf('.'))
  const own = hits.filter((hit) => hit.path === path)
  const alike = hits.filter((hit) => hit.path.endsWith(extension))
  return (own.length > 0 ? own : alike.length > 0 ? alike : hits).map(({ path: at, line, column, length }) => ({
    path: at,
    range: { start: { line: line - 1, character: column }, end: { line: line - 1, character: column + length } }
  }))
}

// Without a language server the word is looked up among everything the project declares.
export const definitionsOf = async ({ path, pos, word }: Origin): Promise<Array<DefinitionTarget>> =>
  (await locationsAt('definitionProvider', path, pos)) ?? declarationsNamed(path, word)
