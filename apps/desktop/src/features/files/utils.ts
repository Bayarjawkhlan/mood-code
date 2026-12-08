import { t } from '@lingui/core/macro'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import {
  file as defaultFileIcon,
  folder as defaultFolderIcon,
  fileExtensions,
  fileNames,
  folderNames
} from 'material-icon-theme/dist/material-icons.json'
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useEditor } from '@/features/editor/store'
import { gitChange } from '@/features/git/utils'
import { ipc } from '@/lib/ipc'
import type { DirEntry, GitFile } from '@/lib/ipc'
import { FOLDER_CHANGE_PRIORITY, MAX_STICKY_ROWS, ROW_HEIGHT, STICKY_MAX_SHARE } from './constants'
import { useFiles } from './store'
import type { FileDraft, GitDecorations, StickyRow, TreeRow } from './types'

export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

export const joinPath = (root: string, relative: string) => `${root.replace(/[\\/]$/, '')}/${relative}`

// VS Code matches icon theme names case-insensitively; the manifest keeps some keys capitalised (CLAUDE.md).
const lowerKeys = (record: Record<string, string>) =>
  new Map(Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]))

const FILE_NAME_ICONS = lowerKeys(fileNames)
const FILE_EXTENSION_ICONS = lowerKeys(fileExtensions)
const FOLDER_ICONS = lowerKeys(folderNames)

const ICON_DIR = '/node_modules/material-icon-theme/icons/'
const ICON_LOADERS = import.meta.glob<string>('/node_modules/material-icon-theme/icons/*.svg', {
  query: '?url',
  import: 'default',
  exhaustive: true
})

// The manifest always names expanded folders `<icon>-open` and files `<icon>.svg` or `<icon>.clone.svg`;
// deriving them keeps `folderNamesExpanded` and `iconDefinitions` (~220 kB) out of the bundle.
const iconLoader = (icon: string) =>
  ICON_LOADERS[`${ICON_DIR}${icon}.svg`] ?? ICON_LOADERS[`${ICON_DIR}${icon}.clone.svg`]

export const fileIconName = (name: string) => {
  const lower = name.toLowerCase()
  const byName = FILE_NAME_ICONS.get(lower)
  if (byName) return byName
  for (let dot = lower.indexOf('.'); dot !== -1; dot = lower.indexOf('.', dot + 1)) {
    const byExtension = FILE_EXTENSION_ICONS.get(lower.slice(dot + 1))
    if (byExtension) return byExtension
  }
  return defaultFileIcon
}

export const folderIconName = (name: string, isOpen: boolean) => {
  const closed = FOLDER_ICONS.get(name.toLowerCase()) ?? defaultFolderIcon
  return isOpen ? `${closed}-open` : closed
}

const iconUrls = new Map<string, string>()
const requestedIcons = new Set<string>()
const iconListeners = new Set<() => void>()

const subscribeIcons = (listener: () => void) => {
  iconListeners.add(listener)
  return () => {
    iconListeners.delete(listener)
  }
}

const loadIcon = (icon: string) => {
  if (requestedIcons.has(icon)) return
  requestedIcons.add(icon)
  const loader = iconLoader(icon)
  if (!loader) return
  loader()
    .then((url) => {
      iconUrls.set(icon, url)
      for (const listener of iconListeners) listener()
    })
    .catch((error: unknown) => console.error('Could not load icon', icon, error))
}

export const useIconUrl = (icon: string) => {
  const url = useSyncExternalStore(subscribeIcons, () => iconUrls.get(icon))
  useEffect(() => {
    if (!url) loadIcon(icon)
  }, [icon, url])
  return url
}

export const buildTreeRows = (
  root: string,
  children: Record<string, Array<DirEntry>>,
  expanded: Record<string, boolean>
) => {
  const rows: Array<TreeRow> = []
  // Git cannot re-include a path under an ignored folder, so ignored passes down to every descendant.
  const walk = (path: string, depth: number, parentIndex: number, isParentIgnored: boolean) => {
    for (const entry of children[path] ?? []) {
      const index = rows.length
      const isOpen = entry.isDir && Boolean(expanded[entry.path])
      const isIgnored = isParentIgnored || entry.isIgnored
      const row: TreeRow = { entry, depth, parentIndex, lastDescendantIndex: index, isOpen, isIgnored }
      rows.push(row)
      if (isOpen) walk(entry.path, depth + 1, index, isIgnored)
      row.lastDescendantIndex = rows.length - 1
    }
  }
  walk(root, 0, -1, false)
  return rows
}

export const stickyRowLimit = (viewportHeight: number) =>
  Math.min(MAX_STICKY_ROWS, Math.floor((viewportHeight * STICKY_MAX_SHARE) / ROW_HEIGHT))

const stickyCandidate = (rows: Array<TreeRow>, slot: number, scrollY: number) => {
  const under = Math.floor(scrollY / ROW_HEIGHT) + slot
  const row = rows[under]
  if (!row) return -1
  if (row.depth === slot) {
    const isCovered = under * ROW_HEIGHT < scrollY + slot * ROW_HEIGHT
    return row.isOpen && row.lastDescendantIndex > under && isCovered ? under : -1
  }
  if (row.depth < slot) return -1
  let index = under
  for (let current = rows[index]; current && current.depth > slot; current = rows[index]) index = current.parentIndex
  return index
}

export const stickyRows = (rows: Array<TreeRow>, scrollY: number, limit: number) => {
  const sticky: Array<StickyRow> = []
  if (scrollY <= 0) return sticky
  for (let slot = 0; slot < limit; slot++) {
    const index = stickyCandidate(rows, slot, scrollY)
    const row = rows[index]
    if (!row) break
    if (slot > 0 && row.parentIndex !== sticky[slot - 1]?.index) break
    const subtreeBottom = (row.lastDescendantIndex + 1) * ROW_HEIGHT - scrollY
    sticky.push({ index, top: Math.min(slot * ROW_HEIGHT, subtreeBottom - ROW_HEIGHT) })
  }
  return sticky
}

export const gitDecorations = (root: string, files: Array<GitFile>): GitDecorations => {
  const decorations: GitDecorations = { files: new Map(), folders: new Map() }
  for (const file of files) {
    const change = gitChange(file.code)
    const relative = file.path.replace(/\/$/, '')
    decorations.files.set(joinPath(root, relative), change)
    if (change === 'ignored') continue
    const parts = relative.split('/')
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = joinPath(root, parts.slice(0, depth).join('/'))
      const current = decorations.folders.get(folder)
      if (!current || FOLDER_CHANGE_PRIORITY[change] > FOLDER_CHANGE_PRIORITY[current]) {
        decorations.folders.set(folder, change)
      }
    }
  }
  return decorations
}

// Same rule CSS sticky uses; Radix sets the viewport to `hidden` until its scrollbar mounts, after child effects.
export const findScrollParent = (element: HTMLElement) => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY !== 'visible' && overflowY !== 'clip') return node
  }
  return null
}

export const offsetWithin = (element: HTMLElement, scroller: HTMLElement) =>
  element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop

const parentFolder = (path: string) => path.replace(/[\\/][^\\/]*$/, '')

export const isInside = (root: string, path: string) =>
  path === root || path.startsWith(`${root.replace(/[\\/]$/, '')}/`)

// A selected folder takes the new entry; a selected file puts it beside itself, like VS Code.
const creationParent = (root: string, path: string | null, children: Record<string, Array<DirEntry>>) => {
  if (path === null || !isInside(root, path) || path === root) return root
  const parent = parentFolder(path)
  const entry = children[parent]?.find((item) => item.path === path)
  if (!entry) return root
  return entry.isDir ? entry.path : parent
}

export const foldersBetween = (root: string, path: string) => {
  const folders: Array<string> = []
  for (let folder = parentFolder(path); folder !== root && isInside(root, folder); folder = parentFolder(folder))
    folders.unshift(folder)
  return folders
}

export const revealInTree = (path: string) => {
  const files = useFiles.getState()
  files.setSelection({ path, activePath: useEditor.getState().activePath })
  files.setRevealing(path)
}

export const useSelectedPath = () => {
  const selection = useFiles((state) => state.selection)
  const activePath = useEditor((state) => state.activePath)
  return selection && selection.activePath === activePath ? selection.path : activePath
}

export const startDraft = (root: string, path: string | null, kind: FileDraft['kind']) => {
  const files = useFiles.getState()
  const parent = creationParent(root, path, files.children)
  for (let folder = parent; folder !== root && isInside(root, folder); folder = parentFolder(folder))
    files.expand(folder)
  files.setDraft({ parent, kind })
}

export const draftNameError = (name: string) => {
  if (/[\\/]/.test(name)) return t`A name cannot contain a slash.`
  if (name === '.' || name === '..') return t`Choose another name.`
  return null
}

// Resolves to an error message for the name row, or null once the entry exists.
export const createDraft = async (draft: FileDraft, name: string): Promise<string | null> => {
  const path = joinPath(draft.parent, name)
  try {
    await (draft.kind === 'file' ? ipc.fsCreateFile(path) : ipc.fsCreateDir(path))
  } catch (error) {
    return String(error)
  }
  const files = useFiles.getState()
  files.setDraft(null)
  await files.loadDir(draft.parent)
  if (draft.kind === 'file') useEditor.getState().openFile(path)
  files.setSelection({ path, activePath: useEditor.getState().activePath })
  return null
}

export const revealInFinder = (path: string) => {
  revealItemInDir(path).catch((error: unknown) => {
    const name = baseName(path)
    const reason = String(error)
    toast.error(t`Could not reveal ${name}: ${reason}`)
  })
}
