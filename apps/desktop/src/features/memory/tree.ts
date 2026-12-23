import type { MemoryNote, MemoryRecentChange } from '@/lib/ipc'
import type { FolderId, FolderNode, VaultView } from './types'

export const folderOf = (path: string): FolderId => path.split('/')[0] ?? path

type Named = { path: string; title: string; label?: string }

// Every bot's MEMORY.md has the heading "Memory", so the bot's name has to come from the app.
export const withBotName = <T extends Named>(
  note: T,
  botNames: Readonly<Record<string, string>>,
  memoryOf: (name: string) => string
): T => {
  const [, handle, rest] = /^bots\/([^/]+)\/(.+)$/.exec(note.path) ?? []
  if (!handle || !rest) return note
  const name = botNames[handle]
  const title = rest === 'MEMORY' ? memoryOf(name ?? handle) : rest === 'SOUL' ? (name ?? note.title) : note.title
  return { ...note, title, ...(note.label === note.title ? { label: `${handle}/${rest}.md` } : {}) }
}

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

type MarkdownNode = { type: string; value?: string; url?: string; children?: Array<MarkdownNode> }

const splitWikiLinks = (text: string, titleOf: (path: string) => string | undefined): Array<MarkdownNode> => {
  const parts: Array<MarkdownNode> = []
  let copied = 0
  for (const match of text.matchAll(/\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/g)) {
    const target = match[1]?.trim() ?? ''
    const path = target.replace(/#.*$/, '').replace(/\.md$/, '')
    if (path === '') continue
    const shown = match[2]?.trim() ?? (target.includes('#') ? target : (titleOf(path) ?? target))
    if (match.index > copied) parts.push({ type: 'text', value: text.slice(copied, match.index) })
    parts.push({
      type: 'link',
      url: `${MEMORY_LINK}${encodeURIComponent(path)}`,
      children: [{ type: 'text', value: shown }]
    })
    copied = match.index + match[0].length
  }
  if (copied < text.length) parts.push({ type: 'text', value: text.slice(copied) })
  return parts
}

// Working on parsed Markdown leaves links in code as they are written.
export const remarkWikiLinks = (titleOf: (path: string) => string | undefined) => {
  const visit = (node: MarkdownNode) => {
    if (!node.children || node.type === 'link') return
    node.children = node.children.flatMap((child) => {
      if (child.type === 'text' && child.value?.includes('[[')) return splitWikiLinks(child.value, titleOf)
      visit(child)
      return [child]
    })
  }
  return visit
}

export const isNotePath = (href: string) => /^(?![a-z][a-z\d+.-]*:|[/#])[^#?]*\.md(?:[#?].*)?$/i.test(href)

export const changedPaths = (changes: ReadonlyArray<MemoryRecentChange>, since: number) =>
  new Set(changes.filter((change) => change.at > since).map((change) => change.path))
