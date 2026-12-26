import type { FolderView } from '@mood-code/protocol'

// Paths start at the home folder, which itself is ''.
export const childPath = (parent: string, name: string) => (parent === '' ? name : `${parent}/${name}`)

export function crumbs(path: string): { name: string; path: string }[] {
  const parts = path.split('/').filter(Boolean)
  return parts.map((name, index) => ({ name, path: parts.slice(0, index + 1).join('/') }))
}

export const shownPath = (path: string) => (path === '' ? '~' : `~/${path}`)

export function matchFolders(folders: readonly FolderView[], query: string) {
  const needle = query.trim().toLowerCase()
  if (needle === '') return folders.slice()
  const starts = (name: string) => name.toLowerCase().startsWith(needle)
  return folders
    .filter(({ name }) => name.toLowerCase().includes(needle))
    .sort((a, b) => Number(starts(b.name)) - Number(starts(a.name)))
}
