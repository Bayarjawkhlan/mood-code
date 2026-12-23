import { msg, t } from '@lingui/core/macro'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import {
  fileExtensions,
  fileNames,
  folderNames,
  file as materialFileIcon,
  folder as materialFolderIcon
} from 'material-icon-theme/dist/material-icons.json'
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useEditor } from '@/features/editor/store'
import { tabsUnder } from '@/features/editor/tabs'
import { isRemotePath } from '@/features/environments/mirror'
import { createAt, refuseOnRemote, renameAt, transferAt, trashAt } from '@/features/environments/utils'
import { gitChange } from '@/features/git/utils'
import { useSearch } from '@/features/search/store'
import { useSettings } from '@/features/settings/store'
import { useLayout } from '@/features/shell/store'
import { registerCommands } from '@/features/shortcuts/store'
import type { Command, CommandRun } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { copyToClipboard } from '@/features/sidebar/utils'
import { commandTabKey, newTerminal } from '@/features/terminal/utils'
import type { DirEntry, GitFile, MovedPath } from '@/lib/ipc'
import { FOLDER_CHANGE_PRIORITY, MAX_STICKY_ROWS, ROW_HEIGHT, STICKY_MAX_SHARE } from './constants'
import { moveWithImports } from './import-moves'
import { followMoves } from './moves'
import { baseName, isInside, joinPath, parentFolder, relativeTo } from './paths'
import { useFiles } from './store'
import type { FileDraft, GitDecorations, StickyRow, TreeItem, TreeRow } from './types'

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
export const defaultFileIcon = materialFileIcon

const defaultFolderIcon = materialFolderIcon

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
    await createAt(path, draft.kind === 'dir')
  } catch (error) {
    return errorText(error)
  }
  const files = useFiles.getState()
  files.setDraft(null)
  await files.loadDir(draft.parent)
  if (draft.kind === 'file') useEditor.getState().openFile(path)
  files.setSelection({ path, activePath: useEditor.getState().activePath })
  return null
}

export const revealInFinder = (path: string) => {
  if (isRemotePath(path)) return refuseOnRemote()
  revealItemInDir(path).catch((error: unknown) => {
    const name = baseName(path)
    const reason = String(error)
    toast.error(t`Could not reveal ${name}: ${reason}`)
  })
}

// Tauri commands reject with the message itself, remote requests with an Error.
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const entryAt = (path: string) => useFiles.getState().children[parentFolder(path)]?.find((entry) => entry.path === path)

export const treeItem = (root: string, path: string): TreeItem => ({
  root,
  path,
  isDir: path === root || entryAt(path)?.isDir === true
})

const folderOf = (item: TreeItem) => (item.isDir ? item.path : parentFolder(item.path))

const selectPath = (path: string) =>
  useFiles.getState().setSelection({ path, activePath: useEditor.getState().activePath })

export const copyItems = (paths: Array<string>) => useFiles.getState().setClipboard({ mode: 'copy', paths })

export const cutItems = (paths: Array<string>) => useFiles.getState().setClipboard({ mode: 'cut', paths })

const intoItself = (sources: ReadonlyArray<string>, folder: string) =>
  sources.find((source) => isInside(source, folder))

const selectPaste = (root: string, folder: string, moves: ReadonlyArray<MovedPath>) => {
  const first = moves[0]
  if (!first) return
  if (folder !== root) useFiles.getState().expand(folder)
  revealInTree(first.to)
}

export const pasteInto = async (item: TreeItem) => {
  const files = useFiles.getState()
  const { clipboard } = files
  if (!clipboard) return
  const folder = folderOf(item)
  const looping = intoItself(clipboard.paths, folder)
  if (looping) {
    const name = baseName(looping)
    toast.error(clipboard.mode === 'cut' ? t`Cannot move ${name} into itself.` : t`Cannot copy ${name} into itself.`)
    return
  }
  try {
    if (clipboard.mode === 'cut') {
      const planned = clipboard.paths.map((from) => ({
        from,
        to: joinPath(folder, baseName(from)),
        isDir: entryAt(from)?.isDir === true
      }))
      const outcome = await moveWithImports(planned)
      if (outcome === 'cancelled') return
      const moves = outcome === 'moved' ? planned : await transferAt(clipboard.paths, folder, 'move')
      if (outcome === 'plain') followMoves(moves)
      files.setClipboard(null)
      selectPaste(item.root, folder, moves)
    } else {
      selectPaste(item.root, folder, await transferAt(clipboard.paths, folder, 'copy'))
    }
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not paste: ${reason}`)
  }
  await useFiles.getState().refreshLoaded()
}

export const startRename = (item: TreeItem) => {
  if (item.path === item.root) return
  selectPath(item.path)
  useFiles.getState().setRenaming(item.path)
}

// Resolves to an error message for the name field, or null once the item has its new name.
export const renameItem = async (path: string, name: string): Promise<string | null> => {
  const files = useFiles.getState()
  let renamed = joinPath(parentFolder(path), name)
  try {
    const outcome = await moveWithImports([{ from: path, to: renamed, isDir: entryAt(path)?.isDir === true }])
    if (outcome === 'cancelled') {
      files.setRenaming(null)
      return null
    }
    if (outcome === 'plain') {
      renamed = await renameAt(path, name)
      followMoves([{ from: path, to: renamed }])
    }
  } catch (error) {
    return errorText(error)
  }
  files.setRenaming(null)
  selectPath(renamed)
  await files.refreshLoaded()
  return null
}

export const unsavedUnder = (paths: ReadonlyArray<string>) => {
  const { dirty, groups } = useEditor.getState()
  const unsaved = groups
    .flatMap((group) => group.tabs)
    .filter((tab) => dirty[tab.id] && paths.some((path) => isInside(path, tab.path)))
  return [...new Set(unsaved.map((tab) => tab.name))]
}

export const requestTrash = (item: TreeItem) => {
  if (item.path === item.root) return
  const paths = [item.path]
  if (useSettings.getState().confirmTrash || unsavedUnder(paths).length > 0) useFiles.getState().setTrashing(paths)
  else void trashItems(paths)
}

export const trashItems = async (paths: Array<string>) => {
  const files = useFiles.getState()
  files.setTrashing(null)
  try {
    await trashAt(paths)
  } catch (error) {
    const reason = errorText(error)
    toast.error(t`Could not move to the Trash: ${reason}`)
    return false
  }
  const { groups, removeTabs, dropBookmarks } = useEditor.getState()
  removeTabs(tabsUnder(groups, paths))
  dropBookmarks((path) => paths.some((gone) => isInside(gone, path)))
  files.forget(paths)
  await files.refreshLoaded()
  return true
}

export const openToSide = (item: TreeItem) => {
  if (item.isDir) return
  useEditor.getState().openToSide(item.path)
  selectPath(item.path)
}

export const openInTerminal = (item: TreeItem) => {
  newTerminal(folderOf(item), commandTabKey())
  useLayout.getState().setTerminalOpen(true)
}

export const findInFolder = (item: TreeItem) => {
  if (isRemotePath(item.root)) return refuseOnRemote()
  const folder = folderOf(item)
  const search = useSearch.getState()
  search.setInclude(folder === item.root ? '' : `${relativeTo(item.root, folder)}/**`)
  search.setShowFilters(true)
  search.requestFocus(null)
  useLayout.getState().showRightSidebar('search')
}

export const copyItemPath = (item: TreeItem) => void copyToClipboard(item.path, t`Path`)

export const copyRelativeItemPath = (item: TreeItem) =>
  void copyToClipboard(relativeTo(item.root, item.path) || '.', t`Relative path`)

// From the palette the target is whatever had focus before it opened, so the tree's selection stands in.
const commandItem = (target: Element | null) => {
  const tree =
    target?.closest<HTMLElement>('[data-files-root]') ?? document.querySelector<HTMLElement>('[data-files-root]')
  const root = tree?.dataset.filesRoot
  if (!root) return null
  const { selection } = useFiles.getState()
  const activePath = useEditor.getState().activePath
  const selected = selection && selection.activePath === activePath ? selection.path : activePath
  const path = target?.closest<HTMLElement>('[data-path]')?.dataset.path ?? selected ?? root
  return treeItem(root, isInside(root, path) ? path : root)
}

const filesCommand = (
  id: string,
  title: Command['title'],
  combo: string | null,
  action: (item: TreeItem) => unknown
): Command => ({
  id,
  title,
  category: 'Files',
  defaultKeys: combo === null ? null : keys(combo),
  when: 'files',
  run: ({ target }: CommandRun) => {
    const item = commandItem(target)
    if (item) void action(item)
  }
})

registerCommands([
  filesCommand('files.newFile', msg`New file`, null, (item) => startDraft(item.root, item.path, 'file')),
  filesCommand('files.newFolder', msg`New folder`, null, (item) => startDraft(item.root, item.path, 'dir')),
  filesCommand('files.openToSide', msg`Open to the side`, 'Ctrl+Enter', openToSide),
  filesCommand('files.revealInFinder', msg`Reveal in Finder`, 'Alt+Meta+KeyR', (item) => revealInFinder(item.path)),
  filesCommand('files.openInTerminal', msg`Open in integrated terminal`, null, openInTerminal),
  filesCommand('files.findInFolder', msg`Find in folder`, 'Alt+Shift+KeyF', findInFolder),
  filesCommand('files.cut', msg`Cut file`, 'Meta+KeyX', (item) => item.path !== item.root && cutItems([item.path])),
  filesCommand('files.copy', msg`Copy file`, 'Meta+KeyC', (item) => copyItems([item.path])),
  filesCommand('files.paste', msg`Paste file`, 'Meta+KeyV', pasteInto),
  filesCommand('files.copyPath', msg`Copy path`, 'Alt+Meta+KeyC', copyItemPath),
  filesCommand('files.copyRelativePath', msg`Copy relative path`, 'Alt+Shift+Meta+KeyC', copyRelativeItemPath),
  filesCommand('files.rename', msg`Rename file`, 'Enter', startRename),
  filesCommand('files.delete', msg`Move to Trash`, 'Meta+Backspace', requestTrash)
])
