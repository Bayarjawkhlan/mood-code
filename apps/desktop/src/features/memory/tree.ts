import type { MemoryNote, MemoryRecentChange } from '@/lib/ipc'
import type { FolderId, FolderNode, VaultView } from './types'

export const folderOf = (path: string): FolderId => path.split('/')[0] ?? path

const matches = (note: MemoryNote, needle: string) =>
  `${note.title}\n${note.label}\n${note.body}`.toLowerCase().includes(needle)

// About me and Notes always show, so a new note has somewhere to go; projects follow by name, then the folders
// of removed projects by slug.
export const buildTree = (vault: VaultView, query: string): Array<FolderNode> => {
  const needle = query.trim().toLowerCase()
  const byFolder = new Map<FolderId, Array<MemoryNote>>()
  for (const note of vault.notes) {
    if (needle && !matches(note, needle)) continue
    byFolder.set(note.scope, [...(byFolder.get(note.scope) ?? []), note])
  }
  const projectFolders = Object.keys(vault.projects)
  const orphans = vault.notes
    .map((note) => note.scope)
    .filter((scope) => scope !== 'me' && scope !== 'notes' && !(scope in vault.projects))
  const named = [...new Set(projectFolders)].sort((a, b) =>
    (vault.projects[a]?.name ?? a).localeCompare(vault.projects[b]?.name ?? b)
  )
  const ids = ['me', 'notes', ...named, ...[...new Set(orphans)].sort()]
  return ids
    .map((id) => ({ id, project: vault.projects[id] ?? null, notes: byFolder.get(id) ?? [] }))
    .filter((folder) =>
      needle
        ? folder.notes.length > 0
        : folder.id === 'me' || folder.id === 'notes' || folder.notes.length > 0 || folder.project !== null
    )
}

export const MEMORY_LINK = 'memory:'

export const linkWikiLinks = (body: string) =>
  body.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_match, target: string, text: string | undefined) => {
    const path = target.trim().replace(/\.md$/, '')
    return `[${(text ?? target).trim()}](${MEMORY_LINK}${encodeURI(path)})`
  })

export const changedPaths = (changes: ReadonlyArray<MemoryRecentChange>, since: number) =>
  new Set(changes.filter((change) => change.at > since).map((change) => change.path))
