import { startCompletion } from '@codemirror/autocomplete'
import { copyLineDown, copyLineUp, moveLineDown, moveLineUp } from '@codemirror/commands'
import { selectNextOccurrence, selectSelectionMatches } from '@codemirror/search'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { isRemotePath } from '@/features/environments/mirror'
import { refuseOnRemote } from '@/features/environments/utils'
import { saveFiles } from '@/features/excerpts/save'
import { fileAtCursor } from '@/features/excerpts/views'
import { baseName } from '@/features/files/paths'
import { revealInFinder } from '@/features/files/utils'
import { closePeekAround } from '@/features/navigation/peek'
import { toggleView } from '@/features/previews/view-mode'
import { useSettings } from '@/features/settings/store'
import { registerCommands, useShortcuts } from '@/features/shortcuts/store'
import type { Command, CommandRun } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { copyToClipboard } from '@/features/sidebar/utils'
import { projectRootOf } from '@/features/workspace/project-root'
import type { DropSide } from '@/lib/drop-zones'
import { ipc } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { docIdOf, formatTab, saveTab } from './buffers'
import { closeTarget } from './close-target'
import { MAX_EDITOR_GROUPS } from './constants'
import { findNext, findPrevious, openFind } from './find'
import { expandSelection } from './selection-steps'
import { useStatus } from './status'
import type { StatusMenu } from './status'
import { groupOf, newGroupId, useEditor } from './store'
import { documentsIn, hasAny, isPinned, openDocuments } from './tabs'
import type { CloseRequest, DocumentTab, EditorTab, TabRef } from './types'
import { viewOf } from './view'

let homeFolder: string | null = null

ipc.homeDir().then(
  (path) => {
    homeFolder = path.replace(/\/$/, '')
  },
  (error: unknown) => console.error('Could not read the home folder', error)
)

// Relative to the deepest project that contains the file, else to the home folder.
export const displayPath = (path: string) => {
  const root = projectRootOf(path)
  if (root) return path.slice(root.length + 1)
  if (homeFolder && path.startsWith(`${homeFolder}/`)) return `~/${path.slice(homeFolder.length + 1)}`
  return path
}

export const tabLabel = (tab: EditorTab) => {
  const { name } = tab
  if (tab.kind !== 'diff') return name
  const { versus, originalPath } = tab
  const other = versus ? (versus.modified ?? versus.original).label : originalPath && baseName(originalPath)
  return other ? t`${name} (${other})` : t`${name} (diff)`
}

export const tabTooltip = (tab: EditorTab) => {
  if (tab.kind === 'excerpts') return tab.name
  const path = displayPath(tab.path)
  if (tab.kind === 'file') return path
  if (tab.versus?.modified) {
    const { label } = tab.versus.modified
    return t`${path} (changes in ${label})`
  }
  const other = tab.versus?.original.label ?? (tab.originalPath && displayPath(tab.originalPath))
  return other ? t`${path} (compared with ${other})` : t`${path} (changes since HEAD)`
}

const selectedIn = (state: EditorState) =>
  state.selection.ranges
    .filter((range) => !range.empty)
    .map((range) => state.sliceDoc(range.from, range.to))
    .join(state.lineBreak)

const selectedText = (view: EditorView) => selectedIn(view.state)

export const copySelection = (view: EditorView, isCut: boolean) => {
  const text = selectedText(view)
  view.focus()
  if (!text) return
  navigator.clipboard.writeText(text).then(
    () => {
      if (isCut && !view.state.readOnly) view.dispatch(view.state.replaceSelection(''), { userEvent: 'delete.cut' })
    },
    (error: unknown) => {
      const reason = String(error)
      toast.error(t`Could not copy: ${reason}`)
    }
  )
}

export const pasteClipboard = (view: EditorView) => {
  view.focus()
  if (view.state.readOnly) return
  navigator.clipboard.readText().then(
    (text) => view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true }),
    (error: unknown) => {
      const reason = String(error)
      toast.error(t`Could not paste: ${reason}`)
    }
  )
}

type FileRef = Pick<DocumentTab, 'id' | 'path'>

const refsOf = (groupId: string, tabs: ReadonlyArray<EditorTab>): Array<TabRef> =>
  tabs.map((tab) => ({ groupId, tabId: tab.id }))

const documentsAt = ({ groupId, tabId }: TabRef) => {
  const tab = groupOf(groupId)?.tabs.find((item) => item.id === tabId)
  return tab ? documentsIn(tab) : []
}

const isAmong = (targets: ReadonlyArray<TabRef>, groupId: string, tabId: string) =>
  targets.some((target) => target.groupId === groupId && target.tabId === tabId)

// Only the last open copy of a dirty document asks; a copy closing while another stays open never does.
const lostWith = (targets: ReadonlyArray<TabRef>) => {
  const { groups, dirty } = useEditor.getState()
  const documentsOf = (isClosing: boolean) =>
    openDocuments(
      groups.map(({ id, tabs }) => ({ tabs: tabs.filter((tab) => isAmong(targets, id, tab.id) === isClosing) }))
    )
  const kept = new Set(documentsOf(false).map((tab) => tab.id))
  return documentsOf(true).filter((tab) => dirty[tab.id] && !kept.has(tab.id))
}

const holding = (targets: ReadonlyArray<TabRef>, documents: ReadonlyArray<DocumentTab>) => {
  const ids = new Set(documents.map((tab) => tab.id))
  return targets.filter((target) => documentsAt(target).some((tab) => ids.has(tab.id)))
}

const removeAllBut = (targets: ReadonlyArray<TabRef>, kept: ReadonlyArray<TabRef>) =>
  useEditor.getState().removeTabs(targets.filter((target) => !kept.includes(target)))

const askAbout = (targets: ReadonlyArray<TabRef>) => {
  // Another close may be asking right now, and its question must not change under the pointer.
  if (useEditor.getState().closing !== null) {
    const stop = useEditor.subscribe(({ closing }) => {
      if (closing !== null) return
      stop()
      askAbout(targets)
    })
    return
  }
  const unsaved = lostWith(targets)
  const left = holding(targets, unsaved)
  removeAllBut(targets, left)
  if (unsaved.length > 0) useEditor.getState().setClosing({ targets: left, unsaved })
}

const saveQuietly = async (targets: ReadonlyArray<TabRef>, documents: ReadonlyArray<DocumentTab>) => {
  await Promise.all(documents.map(saveTab))
  askAbout(targets)
}

const requestClose = (targets: ReadonlyArray<TabRef>) => {
  const { diskChanges, removeTabs, setClosing } = useEditor.getState()
  const unsaved = lostWith(targets)
  if (unsaved.length === 0) {
    removeTabs(targets)
    return
  }
  // Auto save never decides about a file that is different on disk, or gone.
  const isQuiet = (tab: DocumentTab) => useSettings.getState().autoSave !== 'off' && !diskChanges[tab.id]
  const quiet = unsaved.filter(isQuiet)
  if (quiet.length > 0) void saveQuietly(targets, quiet)
  else setClosing({ targets: [...targets], unsaved })
}

// Text that became unsaved after the question was asked is nobody's to drop, so it asks again.
const closeDecided = ({ targets, unsaved: named }: CloseRequest, isDiscarded: boolean) => {
  const decided = new Set(named.map((tab) => tab.id))
  const unsaved = lostWith(targets)
  const unnamed = unsaved.filter((tab) => !decided.has(tab.id))
  removeAllBut(targets, holding(targets, isDiscarded ? unnamed : unsaved))
  if (unnamed.length > 0) askAbout(holding(targets, unnamed))
}

export const discardAndClose = (request: CloseRequest) => {
  useEditor.getState().setClosing(null)
  closeDecided(request, true)
}

// A save that fails, or typing during it, leaves its tab open.
export const saveAndClose = async (request: CloseRequest) => {
  useEditor.getState().setClosing(null)
  await Promise.all(request.unsaved.map(saveTab))
  closeDecided(request, false)
}

export const closeTab = (ref: TabRef) => requestClose([ref])

export const unsavedTabs = () => {
  const { groups, dirty } = useEditor.getState()
  return openDocuments(groups).filter((tab) => dirty[tab.id])
}

// True when none of them is left unsaved; a save that fails keeps its tab dirty.
export const saveTabs = async (tabs: ReadonlyArray<DocumentTab>) => {
  await Promise.all(tabs.map(saveTab))
  return !tabs.some((tab) => useEditor.getState().dirty[tab.id])
}

export const closeOthers = (ref: TabRef) =>
  requestClose(
    refsOf(ref.groupId, groupOf(ref.groupId)?.tabs.filter((tab) => tab.id !== ref.tabId && !isPinned(tab)) ?? [])
  )

export const closeSaved = (groupId: string) => {
  const { dirty } = useEditor.getState()
  requestClose(refsOf(groupId, groupOf(groupId)?.tabs.filter((tab) => !hasAny(tab, dirty) && !isPinned(tab)) ?? []))
}

export const closeAll = (groupId: string) =>
  requestClose(refsOf(groupId, groupOf(groupId)?.tabs.filter((tab) => !isPinned(tab)) ?? []))

export const togglePinned = (tab: EditorTab, ref: TabRef) => useEditor.getState().setPinned(ref, !isPinned(tab))

export const copyPath = (tab: FileRef) => void copyToClipboard(tab.path, t`Path`)

export const copyRelativePath = (tab: FileRef) => void copyToClipboard(displayPath(tab.path), t`Relative path`)

export const revealTab = (tab: FileRef) => revealInFinder(tab.path)

// With two groups the copy goes into the other one, whichever side was asked for.
export const splitTab = (ref: TabRef, side: DropSide) => {
  const { groups, transferTab } = useEditor.getState()
  const other = groups.find((group) => group.id !== ref.groupId)
  if (groups.length >= MAX_EDITOR_GROUPS && other) transferTab(ref, { groupId: other.id }, 'copy')
  else transferTab(ref, { groupId: newGroupId(), side }, 'copy')
}

const focusedGroup = () => groupOf(useEditor.getState().focusedGroupId)

const cycleTab = (step: 1 | -1) => {
  const group = focusedGroup()
  if (!group) return
  const index = group.tabs.findIndex((tab) => tab.id === group.activeId)
  const next = group.tabs.at((index + step) % group.tabs.length)
  if (next) useEditor.getState().setActive(group.id, next.id)
}

const onEditorView =
  (command: (view: EditorView) => boolean) =>
  ({ target }: CommandRun) => {
    const view = viewOf(target)
    if (view) command(view)
  }

// The defaults are CodeMirror's own keys, so the editor acts as before now that the registry takes them first.
const selectionCommand = (
  id: string,
  title: MessageDescriptor,
  combo: string,
  command: (view: EditorView) => boolean
): Command => ({
  id,
  title,
  category: 'Editor',
  defaultKeys: keys(combo),
  when: 'editor',
  run: onEditorView(command)
})

const withActiveTab = (action: (tab: EditorTab, ref: TabRef) => unknown) => () => {
  const group = focusedGroup()
  const tab = group?.tabs.find((item) => item.id === group.activeId)
  if (group && tab) void action(tab, { groupId: group.id, tabId: tab.id })
}

const peekedPath = (target: Element | null) =>
  target?.closest<HTMLElement>('[data-peek-path]')?.dataset.peekPath ?? null

const formatFile = ({ id, path }: FileRef) => (isRemotePath(path) ? refuseOnRemote() : formatTab(id, { isAsked: true }))

export const formatIn = (view: EditorView) => {
  const tabId = view.dom.closest<HTMLElement>('[data-excerpts]')?.dataset.excerpts
  const path = tabId === undefined ? docIdOf(view) : (fileAtCursor(tabId)?.path ?? null)
  if (path !== null) void formatFile({ id: path, path })
}

const closeWindow = () =>
  ipc.windowClose().catch((error: unknown) => console.error('Could not close the window', error))

const closeInEditor = () => {
  const { groups, focusedGroupId, closeGroup } = useEditor.getState()
  const target = closeTarget(groups, focusedGroupId, isIdeWindow)
  if (!target) return
  switch (target.kind) {
    case 'tab':
      closeTab(target.ref)
      return
    case 'leave':
      useEditor.getState().setActive(target.to.groupId, target.to.tabId)
      return
    case 'group':
      closeGroup(target.groupId)
      return
    case 'window':
      void closeWindow()
  }
}

const tabCommand = (
  id: string,
  title: MessageDescriptor,
  combo: string | null,
  action: (tab: EditorTab, ref: TabRef) => unknown
): Command => ({
  id,
  title,
  category: 'Editor',
  defaultKeys: combo === null ? null : keys(combo),
  when: 'editor',
  run: withActiveTab(action)
})

const fileCommand = (
  id: string,
  title: MessageDescriptor,
  combo: string,
  action: (file: FileRef) => unknown
): Command => ({
  id,
  title,
  category: 'Editor',
  defaultKeys: keys(combo),
  when: 'editor',
  run: ({ target }) => {
    const path = peekedPath(target)
    if (path !== null) void action({ id: path, path })
    else
      withActiveTab((tab) => {
        const file = tab.kind === 'excerpts' ? fileAtCursor(tab.id) : tab
        if (file) void action(file)
      })()
  }
})

const statusCommand = (menu: StatusMenu, title: MessageDescriptor, combo: string | null = null): Command => ({
  id: `editor.status.${menu}`,
  title,
  category: 'Editor',
  defaultKeys: combo === null ? null : keys(combo),
  when: 'editor',
  run: ({ target }) => {
    // The bottom line shows the file around a Peek, never the one in it.
    if (peekedPath(target) !== null) return
    withActiveTab((tab, { groupId }) => {
      if (tab.kind === 'file') useStatus.getState().setOpen({ groupId, menu })
    })()
  }
})

const goToCommand = (id: string, title: MessageDescriptor, combo: string, query: string): Command => ({
  id,
  title,
  category: 'General',
  defaultKeys: keys(combo),
  when: 'always',
  run: () => {
    useShortcuts.getState().setPaletteOpen(false)
    useEditor.getState().setQuickOpen(true, query)
  }
})

registerCommands([
  {
    id: 'editor.quickOpen',
    title: msg`Go to file`,
    category: 'General',
    defaultKeys: keys('Meta+KeyP'),
    when: 'always',
    run: () => {
      useShortcuts.getState().setPaletteOpen(false)
      useEditor.getState().setQuickOpen(true)
    }
  },
  goToCommand('editor.goToSymbol', msg`Go to symbol in file`, 'Shift+Meta+KeyO', '@'),
  goToCommand('editor.goToProjectSymbol', msg`Go to symbol in project`, 'Meta+KeyT', '#'),
  {
    id: 'editor.save',
    title: msg`Save`,
    category: 'Editor',
    defaultKeys: keys('Meta+KeyS'),
    when: 'editor',
    run: ({ target }) => {
      const path = peekedPath(target)
      if (path !== null) void saveTab({ id: path })
      else withActiveTab((tab) => (tab.kind === 'excerpts' ? saveFiles(tab.files) : saveTab(tab)))()
    }
  },
  fileCommand('editor.format', msg`Format document`, 'Alt+Shift+KeyF', formatFile),
  {
    id: 'editor.closeTab',
    title: msg`Close tab`,
    category: 'Editor',
    defaultKeys: keys('Meta+KeyW'),
    when: 'editor',
    run: ({ target }) => {
      if (!closePeekAround(target)) closeInEditor()
    }
  },
  tabCommand('editor.closeOthers', msg`Close other tabs`, 'Alt+Meta+KeyT', (_tab, ref) => closeOthers(ref)),
  // ⌘R U and ⌘R W join these once two-step keys exist.
  tabCommand('editor.closeSaved', msg`Close saved tabs`, 'Meta+KeyR KeyU', (_tab, ref) => closeSaved(ref.groupId)),
  tabCommand('editor.closeAll', msg`Close all tabs`, 'Meta+KeyR KeyW', (_tab, ref) => closeAll(ref.groupId)),
  tabCommand('editor.togglePinned', msg`Pin or unpin tab`, 'Meta+KeyR KeyP', togglePinned),
  tabCommand('editor.keepTab', msg`Keep the preview tab open`, 'Meta+KeyR Enter', (_tab, ref) =>
    useEditor.getState().keepTab(ref)
  ),
  fileCommand('editor.toggleView', msg`Switch between preview and code`, 'Shift+Meta+KeyV', ({ path }) =>
    toggleView(path)
  ),
  fileCommand('editor.copyPath', msg`Copy path`, 'Alt+Meta+KeyC', copyPath),
  fileCommand('editor.copyRelativePath', msg`Copy relative path`, 'Alt+Shift+Meta+KeyC', copyRelativePath),
  fileCommand('editor.revealInFinder', msg`Reveal in Finder`, 'Alt+Meta+KeyR', revealTab),
  tabCommand('editor.splitLeft', msg`Split editor left`, null, (_tab, ref) => splitTab(ref, 'left')),
  tabCommand('editor.splitRight', msg`Split editor right`, 'Meta+Backslash', (_tab, ref) => splitTab(ref, 'right')),
  {
    id: 'editor.reopenClosedTab',
    title: msg`Reopen closed tab`,
    category: 'Editor',
    defaultKeys: keys('Shift+Meta+KeyT'),
    when: 'always',
    run: () => useEditor.getState().reopenClosed()
  },
  {
    id: 'editor.find',
    title: msg`Find in file`,
    category: 'Editor',
    defaultKeys: keys('Meta+KeyF'),
    when: 'editor',
    run: onEditorView((view) => openFind(view, false))
  },
  {
    id: 'editor.replace',
    title: msg`Replace in file`,
    category: 'Editor',
    defaultKeys: keys('Alt+Meta+KeyF'),
    when: 'editor',
    run: onEditorView((view) => openFind(view, true))
  },
  selectionCommand('editor.findNext', msg`Find next`, 'Meta+KeyG', findNext),
  selectionCommand('editor.findPrevious', msg`Find previous`, 'Shift+Meta+KeyG', findPrevious),
  {
    id: 'editor.previousTab',
    title: msg`Previous tab`,
    category: 'Editor',
    defaultKeys: keys('Shift+Meta+BracketLeft'),
    when: 'editor',
    run: () => cycleTab(-1)
  },
  {
    id: 'editor.nextTab',
    title: msg`Next tab`,
    category: 'Editor',
    defaultKeys: keys('Shift+Meta+BracketRight'),
    when: 'editor',
    run: () => cycleTab(1)
  },
  {
    id: 'editor.focusBreadcrumbs',
    title: msg`Go to the breadcrumbs`,
    category: 'Editor',
    defaultKeys: keys('Shift+Meta+Period'),
    when: 'editor',
    run: () => {
      const { focusedGroupId } = useEditor.getState()
      const crumbs = document.querySelectorAll<HTMLElement>(`[data-breadcrumbs="${focusedGroupId}"] button`)
      crumbs[crumbs.length - 1]?.focus()
    }
  },
  statusCommand('cursor', msg`Go to line`, 'Ctrl+KeyG'),
  statusCommand('indent', msg`Change indentation`),
  statusCommand('lineEnding', msg`Change line endings`),
  statusCommand('encoding', msg`Change encoding`),
  statusCommand('language', msg`Change language`),
  selectionCommand('editor.showCompletions', msg`Show completions`, 'Ctrl+Space', startCompletion),
  selectionCommand('editor.expandSelection', msg`Expand selection`, 'Meta+KeyI', expandSelection),
  selectionCommand('editor.copyLineUp', msg`Copy line up`, 'Alt+Shift+ArrowUp', copyLineUp),
  selectionCommand('editor.copyLineDown', msg`Copy line down`, 'Alt+Shift+ArrowDown', copyLineDown),
  selectionCommand('editor.moveLineUp', msg`Move line up`, 'Alt+ArrowUp', moveLineUp),
  selectionCommand('editor.moveLineDown', msg`Move line down`, 'Alt+ArrowDown', moveLineDown),
  selectionCommand('editor.addNextOccurrence', msg`Add next occurrence`, 'Meta+KeyD', selectNextOccurrence),
  selectionCommand(
    'editor.selectAllOccurrences',
    msg`Select all occurrences`,
    'Shift+Meta+KeyL',
    selectSelectionMatches
  )
])
