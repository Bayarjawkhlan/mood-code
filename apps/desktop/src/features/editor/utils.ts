import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  startCompletion
} from '@codemirror/autocomplete'
import {
  copyLineDown,
  copyLineUp,
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  moveLineDown,
  moveLineUp,
  selectParentSyntax
} from '@codemirror/commands'
import {
  HighlightStyle,
  LRLanguage,
  LanguageDescription,
  LanguageSupport,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { diff } from '@codemirror/merge'
import type { DiffConfig } from '@codemirror/merge'
import {
  highlightSelectionMatches,
  openSearchPanel,
  searchKeymap,
  selectNextOccurrence,
  selectSelectionMatches
} from '@codemirror/search'
import { Annotation, Compartment, EditorState, RangeSetBuilder, Text, Transaction } from '@codemirror/state'
import type { ChangeSet, ChangeSpec, Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection
} from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { styleTags, tags } from '@lezer/highlight'
import type { MessageDescriptor } from '@lingui/core'
import { msg, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { isRemotePath } from '@/features/environments/mirror'
import { readFileAt, refuseOnRemote, writeFileAt } from '@/features/environments/utils'
import { isInside, joinPath, movedPath } from '@/features/files/paths'
import { revealInFinder } from '@/features/files/utils'
import { formatDocument } from '@/features/formatter/utils'
import { completionFeatures } from '@/features/language-server/completion-extension'
import { languageFeatures } from '@/features/language-server/extensions'
import type { LspRange } from '@/features/language-server/types'
import {
  changeDocument,
  closeDocument,
  isLanguagePath,
  openDocument,
  saveDocument
} from '@/features/language-server/utils'
import { isDarkTheme, useSettings } from '@/features/settings/store'
import { registerCommands, useShortcuts } from '@/features/shortcuts/store'
import type { Command, CommandRun } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { copyToClipboard } from '@/features/sidebar/utils'
import { projectRootOf } from '@/features/workspace/utils'
import { boxOf, dropZoneAt, halfOf, trackPointerDrag } from '@/lib/drop-zones'
import type { Box, DropSide, PointerStart } from '@/lib/drop-zones'
import { ipc } from '@/lib/ipc'
import type { MovedPath } from '@/lib/ipc'
import { isIdeWindow } from '@/lib/window'
import { closeTarget } from './close-target'
import { MAX_EDITOR_GROUPS } from './constants'
import { lineEndingOf } from './line-endings'
import type { LineEnding } from './line-endings'
import { newGroupId, useEditor } from './store'
import type { TabDestination } from './store'
import type { CloseRequest, DragTarget, EditorReveal, EditorTab, TabDrag, TabRef } from './types'

// One slot per editor group showing the file: its own state keeps that group's selection and undo history. `view` is
// set while the group's view shows the slot; `state` is stale until the view lets go of it.
type Slot = { state: EditorState; view: EditorView | null }

// `eol` is what the file on disk uses: CodeMirror holds every document with \n, so a save puts it back.
type Buffer = { saved: Text; eol: LineEnding; slots: Map<string, Slot> }

const buffers = new Map<string, Buffer>()

// Every editable view showing a document, so format, save and the document's other copies reach it.
const liveViews = new Map<string, Set<EditorView>>()

let pendingReveal: (EditorReveal & { path: string }) | null = null

// Unsaved text of a moved or renamed file, used instead of the disk text when its buffer opens at the new path.
const carried = new Map<string, Text>()

// Marks a change forwarded from another copy of the document, so it is not forwarded back.
const synced = Annotation.define<boolean>()

const forwarded = (changes: ChangeSet) => ({
  changes,
  annotations: [synced.of(true), Transaction.addToHistory.of(false)]
})

const isForwarded = (update: ViewUpdate) => update.transactions.some((transaction) => transaction.annotation(synced))

// CodeMirror splits lines on \r\n, \r and \n and joins them with \n, so text from disk is compared in that form.
const docText = (text: string) => Text.of(text.split(/\r\n?|\n/))

// `Text.eq` skips the subtrees an edit left shared, so this stays cheap on every keystroke.
const isUnsaved = (doc: Text | undefined | null, saved: Text) => !doc?.eq(saved)

const stateOf = (slot: Slot) => slot.view?.state ?? slot.state

const docOf = (buffer: Buffer) => {
  const slot = buffer.slots.values().next().value
  return slot ? stateOf(slot).doc : null
}

const openDocuments = () => [...buffers.values()].flatMap((buffer) => docOf(buffer) ?? [])

const applyToSlot = (slot: Slot, changes: ChangeSet) => {
  if (slot.view) slot.view.dispatch(forwarded(changes))
  else slot.state = slot.state.update(forwarded(changes)).state
}

const firstLiveView = (docId: string) => liveViews.get(docId)?.values().next().value ?? null

const applyReveal = (view: EditorView, { line, column, length }: EditorReveal) => {
  const { doc } = view.state
  const target = doc.line(Math.min(Math.max(line, 1), doc.lines))
  const from = Math.min(target.from + column, target.to)
  const to = Math.min(from + length, target.to)
  view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
  view.focus()
}

const trackView = (docId: string) =>
  ViewPlugin.define((view) => {
    liveViews.set(docId, (liveViews.get(docId) ?? new Set()).add(view))
    if (pendingReveal?.path === docId) {
      const reveal = pendingReveal
      pendingReveal = null
      // A plugin may not dispatch while the view is being set up.
      requestAnimationFrame(() => applyReveal(view, reveal))
    }
    return {
      destroy: () => {
        const views = liveViews.get(docId)
        views?.delete(view)
        if (views?.size === 0) liveViews.delete(docId)
      }
    }
  })

export const languageCompartment = new Compartment()
export const fontCompartment = new Compartment()
export const wrapCompartment = new Compartment()
const schemeCompartment = new Compartment()

const schemedViews = new Set<EditorView>()

const darkTheme = () => EditorView.darkTheme.of(isDarkTheme(useSettings.getState().theme))

const syncScheme = (view: EditorView) => {
  if (view.state.facet(EditorView.darkTheme) === isDarkTheme(useSettings.getState().theme)) return
  view.dispatch({ effects: schemeCompartment.reconfigure(darkTheme()) })
}

const trackScheme = ViewPlugin.define((view) => {
  schemedViews.add(view)
  // A cached buffer state may carry an earlier theme's scheme, and a plugin may not dispatch during setup.
  requestAnimationFrame(() => {
    if (schemedViews.has(view)) syncScheme(view)
  })
  return { destroy: () => schemedViews.delete(view) }
})

export const colorScheme = (): Extension => [schemeCompartment.of(darkTheme()), trackScheme]

useSettings.subscribe((state, previous) => {
  if (state.theme !== previous.theme || state.userThemes !== previous.userThemes) schemedViews.forEach(syncScheme)
  if (state.codeFontFamily !== previous.codeFontFamily) {
    // A font set through a CSS variable resizes no element CodeMirror observes, so its cached glyph widths go stale.
    const measure = () => schemedViews.forEach((view) => view.requestMeasure())
    measure()
    void document.fonts.ready.then(measure)
  }
})

const highlightStyle = HighlightStyle.define([
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: 'var(--code-comment)',
    fontStyle: 'italic'
  },
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.definitionKeyword,
      tags.modifier
    ],
    color: 'var(--code-keyword)'
  },
  { tag: [tags.string, tags.special(tags.string), tags.character, tags.docString], color: 'var(--code-string)' },
  { tag: [tags.regexp, tags.escape], color: 'var(--code-support)' },
  { tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom], color: 'var(--code-number)' },
  { tag: [tags.constant(tags.variableName), tags.unit], color: 'var(--code-number)' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName],
    color: 'var(--code-function)'
  },
  {
    tag: [tags.standard(tags.variableName), tags.standard(tags.function(tags.variableName))],
    color: 'var(--code-support)'
  },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.self, tags.labelName], color: 'var(--code-type)' },
  { tag: [tags.variableName, tags.propertyName, tags.tagName, tags.invalid], color: 'var(--code-variable)' },
  { tag: [tags.attributeName], color: 'var(--code-attribute)' },
  { tag: [tags.operator, tags.derefOperator, tags.definitionOperator], color: 'var(--code-operator)' },
  {
    tag: [tags.arithmeticOperator, tags.compareOperator, tags.logicOperator, tags.bitwiseOperator, tags.updateOperator],
    color: 'var(--code-support)'
  },
  { tag: [tags.punctuation, tags.separator, tags.bracket], color: 'var(--code-punctuation)' },
  { tag: [tags.heading], color: 'var(--code-variable)', fontWeight: 'bold' },
  { tag: [tags.strong], color: 'var(--code-number)', fontWeight: 'bold' },
  { tag: [tags.emphasis], color: 'var(--code-keyword)', fontStyle: 'italic' },
  { tag: [tags.strikethrough], textDecoration: 'line-through' },
  { tag: [tags.link], color: 'var(--code-function)', textDecoration: 'underline' },
  { tag: [tags.url], color: 'var(--code-support)' },
  { tag: [tags.monospace], color: 'var(--code-string)' },
  { tag: [tags.quote], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.documentMeta], color: 'var(--code-comment)' },
  { tag: [tags.meta], color: 'var(--code-attribute)' }
])

const editorTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--background)', color: 'var(--foreground)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--code-cursor)' },
  '.cm-gutters': { backgroundColor: 'var(--background)', color: 'var(--code-line-number)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--code-line-highlight)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--code-line-number-active)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--code-selection) !important'
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--code-cursor)', borderLeftWidth: '2px' },
  '.cm-selectionMatch': {
    backgroundColor: 'color-mix(in srgb, var(--code-selection) 55%, transparent)',
    outline: '1px solid var(--code-selection)',
    borderRadius: '2px'
  },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--accent)', outline: '1px solid var(--border)' },
  '.cm-panels': { backgroundColor: 'var(--sidebar)', color: 'var(--foreground)', borderColor: 'var(--border)' },
  '.cm-textfield': {
    backgroundColor: 'var(--input-background)',
    border: '1px solid var(--input)',
    borderRadius: '4px'
  },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--secondary)', border: '1px solid var(--border)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    borderColor: 'var(--border)'
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'var(--accent)',
    color: 'var(--accent-foreground)'
  },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--muted)', border: 'none', color: 'var(--muted-foreground)' },
  '.cm-foldGutter .cm-gutterElement': { opacity: '0', transition: 'opacity 150ms' },
  '.cm-gutters:hover .cm-foldGutter .cm-gutterElement': { opacity: '1' }
})

const activeLine = Decoration.line({ class: 'cm-activeLine' })

const activeLines = (view: EditorView): DecorationSet => {
  const builder = new RangeSetBuilder<Decoration>()
  let last = -1
  for (const range of view.state.selection.ranges) {
    if (!range.empty) continue
    const { from } = view.lineBlockAt(range.head)
    if (from > last) builder.add(from, from, activeLine)
    last = from
  }
  return builder.finish()
}

// The line highlight paints over CodeMirror's selection layer, so as in VS Code it shows only on empty selections.
const highlightCursorLine = ViewPlugin.define(
  (view) => ({
    decorations: activeLines(view),
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet) this.decorations = activeLines(update.view)
    }
  }),
  { decorations: (plugin) => plugin.decorations }
)

export const fontTheme = (size: number) => EditorView.theme({ '&': { fontSize: `${size}px` } })

export const wrapExtension = (wrap: boolean): Extension => (wrap ? EditorView.lineWrapping : [])

const currentText = (docId: string) => {
  const file = buffers.get(docId)
  if (file) return docOf(file)?.toString() ?? null
  return firstLiveView(docId)?.state.doc.toString() ?? diffBuffers.get(docId)?.modified?.toString() ?? null
}

// A change from outside the views (format, reload) goes into one live view, whose listener forwards it to the others.
const applyToFile = (path: string, buffer: Buffer, changes: ChangeSpec, isUndoable: boolean) => {
  const annotations = isUndoable ? [] : [Transaction.addToHistory.of(false)]
  const slots = [...buffer.slots.values()]
  const live = slots.find((slot) => slot.view)
  if (live?.view) return live.view.dispatch({ changes, annotations })
  let applied: ChangeSet | null = null
  for (const slot of slots) {
    const transaction = slot.state.update({ changes, annotations })
    slot.state = transaction.state
    applied ??= transaction.changes
  }
  const doc = docOf(buffer)
  if (applied && doc) changeDocument(path, applied, doc)
  useEditor.getState().setDirty(path, isUnsaved(doc, buffer.saved))
}

const changeBetween = (before: string, after: string) => {
  const shorter = Math.min(before.length, after.length)
  let start = 0
  while (start < shorter && before[start] === after[start]) start++
  let end = 0
  while (end < shorter - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) }
}

const replaceText = (tabId: string, text: string) => {
  const current = currentText(tabId)
  if (current === null || current === text) return
  const changes = changeBetween(current, text)
  const file = buffers.get(tabId)
  if (file) return applyToFile(tabId, file, changes, true)
  const view = firstLiveView(tabId)
  const diffBuffer = diffBuffers.get(tabId)
  if (view) {
    view.dispatch({ changes })
  } else if (diffBuffer) {
    diffBuffer.modified = docText(text)
    useEditor.getState().setDirty(tabId, isDiffUnsaved(diffBuffer))
  }
}

let homeFolder: string | null = null

ipc.homeDir().then(
  (path) => {
    homeFolder = path.replace(/\/$/, '')
  },
  (error: unknown) => console.error('Could not read the home folder', error)
)

// Relative to the deepest project that contains the file, else to the home folder.
const displayPath = (path: string) => {
  const root = projectRootOf(path)
  if (root) return path.slice(root.length + 1)
  if (homeFolder && path.startsWith(`${homeFolder}/`)) return `~/${path.slice(homeFolder.length + 1)}`
  return path
}

export const tabLabel = (tab: EditorTab) => {
  const { name } = tab
  return tab.kind === 'diff' ? t`${name} (diff)` : name
}

export const tabTooltip = (tab: EditorTab) => {
  const path = displayPath(tab.path)
  return tab.kind === 'diff' ? t`${path} (changes since HEAD)` : path
}

const formatTab = async (tabId: string) => {
  const tab = useEditor
    .getState()
    .groups.flatMap((group) => group.tabs)
    .find((item) => item.id === tabId)
  if (!tab) return
  const root = tab.kind === 'diff' ? tab.root : projectRootOf(tab.path)
  const text = currentText(tabId)
  if (isRemotePath(tab.path)) return
  if (!root || text === null) return
  const formatted = await formatDocument(root, tab.path, text)
  // Typing during a slow formatter wins over its output.
  if (formatted === null || currentText(tabId) !== text) return
  replaceText(tabId, formatted)
}

const saveFile = async (path: string) => {
  const buffer = buffers.get(path)
  if (!buffer) return
  if (useSettings.getState().formatOnSave) await formatTab(path)
  const written = docOf(buffer)
  if (!written) return
  try {
    await writeFileAt(path, written.sliceString(0, undefined, buffer.eol))
    buffer.saved = written
    saveDocument(path)
    // Typing during the write is not on disk, so it stays unsaved.
    useEditor.getState().setDirty(path, isUnsaved(docOf(buffer), written))
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not save: ${reason}`)
  }
}

const viewExtensions = (fontSize: number, wrap: boolean, showLineNumbers = true): Extension => [
  showLineNumbers ? lineNumbers() : [],
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  foldGutter(),
  drawSelection(),
  syntaxHighlighting(highlightStyle),
  bracketMatching(),
  highlightSelectionMatches(),
  editorTheme,
  colorScheme(),
  languageCompartment.of([]),
  fontCompartment.of(fontTheme(fontSize)),
  wrapCompartment.of(wrapExtension(wrap))
]

const editingKeys = (onChange: (update: ViewUpdate) => void): Extension => [
  history(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightCursorLine,
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    // ⌘F is the registry's `editor.find`, so a rebinding moves it.
    ...searchKeymap.filter((binding) => binding.key !== 'Mod-f'),
    ...historyKeymap,
    ...foldKeymap,
    // ⌃Space is the registry's `editor.showCompletions`.
    ...completionKeymap.filter((binding) => binding.key !== 'Ctrl-Space'),
    indentWithTab
  ]),
  EditorView.updateListener.of((update) => {
    if (update.docChanged) onChange(update)
  })
]

const editingExtensions = (tabId: string, onChange: (update: ViewUpdate) => void): Extension => [
  trackView(tabId),
  editingKeys(onChange)
]

export const plainEditorExtensions = (
  fontSize: number,
  wrap: boolean,
  onChange: (update: ViewUpdate) => void,
  showLineNumbers = false
): Extension => [viewExtensions(fontSize, wrap, showLineNumbers), editingKeys(onChange)]

const revealRange = (path: string, { start, end }: LspRange) =>
  revealInFile(path, {
    line: start.line + 1,
    column: start.character,
    length: end.line === start.line ? Math.max(end.character - start.character, 0) : 0
  })

// A library's own files (node_modules, TypeScript's lib.*.d.ts) open from Go to Definition for reading only.
const isReadOnlyPath = (path: string) =>
  path.includes('/node_modules/') || (path.endsWith('.d.ts') && projectRootOf(path) === null)

const baseExtensions = (path: string, fontSize: number, wrap: boolean): Extension => [
  viewExtensions(fontSize, wrap),
  editingExtensions(path, (update) => {
    const buffer = buffers.get(path)
    if (!buffer) return
    const slots = [...buffer.slots.values()]
    const source = slots.find((slot) => slot.view === update.view)
    if (!source) return
    if (!isForwarded(update)) {
      for (const slot of slots) if (slot !== source) applyToSlot(slot, update.changes)
      changeDocument(path, update.changes, update.state.doc)
    }
    useEditor.getState().setDirty(path, isUnsaved(update.state.doc, buffer.saved))
  }),
  isLanguagePath(path) ? languageFeatures(path, revealRange) : [],
  completionFeatures({ path, project: projectRootOf(path) ?? path, documents: openDocuments }),
  isReadOnlyPath(path) ? EditorState.readOnly.of(true) : []
]

const isOpenIn = (groupId: string, docId: string) =>
  useEditor.getState().groups.some((group) => group.id === groupId && group.tabs.some((tab) => tab.id === docId))

// A group opening a file another group already has gets a copy of the current document, not the file on disk.
export const loadBuffer = async (path: string, groupId: string, fontSize: number, wrap: boolean) => {
  const ready = buffers.get(path)?.slots.get(groupId)
  if (ready) return ready
  let buffer = buffers.get(path)
  if (!buffer) {
    const text = await readFileAt(path)
    if (!isOpenIn(groupId, path)) return null
    buffer = buffers.get(path) ?? { saved: docText(text), eol: lineEndingOf(text), slots: new Map() }
    buffers.set(path, buffer)
  }
  const existing = buffer.slots.get(groupId)
  if (existing) return existing
  const first = buffer.slots.values().next().value
  const source = first ? stateOf(first) : null
  const moved = source ? undefined : carried.get(path)
  const doc = source?.doc ?? moved ?? buffer.saved
  carried.delete(path)
  const slot: Slot = {
    state: EditorState.create({
      doc,
      selection: source?.selection,
      extensions: baseExtensions(path, fontSize, wrap)
    }),
    view: null
  }
  buffer.slots.set(groupId, slot)
  openDocument(path, doc)
  if (moved) useEditor.getState().setDirty(path, isUnsaved(doc, buffer.saved))
  return slot
}

export const attachView = (path: string, groupId: string, view: EditorView) => {
  const slot = buffers.get(path)?.slots.get(groupId)
  if (!slot) return false
  view.setState(slot.state)
  slot.view = view
  return true
}

export const detachView = (path: string, groupId: string, view: EditorView) => {
  const slot = buffers.get(path)?.slots.get(groupId)
  if (!slot || slot.view !== view) return
  slot.state = view.state
  slot.view = null
}

// Moving a tab hands its slot to the target group, so its undo history and selection go with it.
const moveSlot = (docId: string, fromGroupId: string, toGroupId: string) => {
  const buffer = buffers.get(docId)
  const slot = buffer?.slots.get(fromGroupId)
  if (!buffer || !slot || buffer.slots.has(toGroupId)) return
  if (slot.view) {
    slot.state = slot.view.state
    slot.view = null
  }
  buffer.slots.delete(fromGroupId)
  buffer.slots.set(toGroupId, slot)
}

export const revealInFile = (path: string, reveal: EditorReveal) => {
  useEditor.getState().openFile(path)
  const view = buffers.get(path)?.slots.get(useEditor.getState().focusedGroupId)?.view
  if (view) applyReveal(view, reveal)
  else pendingReveal = { ...reveal, path }
}

// lang-rust tags `tokio::fs::read(` and the names a `use` line imports as plain variables.
const STYLE_OVERRIDES: Partial<Record<string, ReturnType<typeof styleTags>>> = {
  Rust: styleTags({
    'CallExpression/ScopedIdentifier/Identifier': tags.function(tags.variableName),
    'UseDeclaration/ScopedIdentifier/BoundIdentifier UseList/BoundIdentifier UseList/ScopedIdentifier/BoundIdentifier':
      tags.typeName
  })
}

const restyled = new Map<string, LanguageSupport>()

// Grammars are separate chunks, so a language downloads the first time a file of that type opens.
export const loadLanguage = async (path: string) => {
  const description = LanguageDescription.matchFilename(languages, path.split('/').pop() ?? path)
  if (!description) return null
  const support = await description.load()
  const override = STYLE_OVERRIDES[description.name]
  if (!override || !(support.language instanceof LRLanguage)) return support
  const cached = restyled.get(description.name)
  if (cached) return cached
  const next = new LanguageSupport(support.language.configure({ props: [override] }), support.support)
  restyled.set(description.name, next)
  return next
}

export const reloadIfClean = async (path: string) => {
  const buffer = buffers.get(path)
  if (!buffer || useEditor.getState().dirty[path]) return
  let text: string
  try {
    text = await readFileAt(path)
  } catch {
    return
  }
  const disk = docText(text)
  const doc = docOf(buffer)
  buffer.eol = lineEndingOf(text)
  if (disk.eq(buffer.saved) || !doc || useEditor.getState().dirty[path]) return
  buffer.saved = disk
  // Only the changed range is replaced, so selections and scroll stay; a reload is not an edit to undo.
  applyToFile(path, buffer, changeBetween(doc.toString(), disk.toString()), false)
}

export const isOpenBuffer = (path: string) => buffers.has(path)

// Another window may have saved a file this one shows, from a folder this window does not watch.
export const reloadOpenBuffers = () => {
  for (const path of buffers.keys()) void reloadIfClean(path)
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

// `modified` is null when the file was deleted from the work tree; such a diff is read-only. Every view of the diff
// rebuilds from the buffer when `revision` moves, so copies in both groups never hold different text.
type DiffBuffer = {
  path: string
  original: string | null
  modified: Text | null
  saved: Text | null
  eol: LineEnding
  revision: number
}

const diffBuffers = new Map<string, DiffBuffer>()

const diffListeners = new Set<() => void>()

export const subscribeDiffs = (listener: () => void) => {
  diffListeners.add(listener)
  return () => {
    diffListeners.delete(listener)
  }
}

export const diffRevision = (id: string) => diffBuffers.get(id)?.revision ?? 0

const isDiffUnsaved = ({ modified, saved }: DiffBuffer) => modified !== null && (saved === null || !modified.eq(saved))

const tint = (token: string, percent: number) => `color-mix(in srgb, var(${token}) ${percent}%, transparent)`

// `&.cm-editor` adds a class so these beat the merge package's light and dark base themes.
const diffTheme = EditorView.theme({
  '&.cm-editor.cm-merge-a .cm-changedLine, &.cm-editor .cm-deletedChunk': {
    backgroundColor: tint('--diff-deleted', 10)
  },
  '&.cm-editor.cm-merge-b .cm-changedLine, &.cm-editor .cm-inlineChangedLine': {
    backgroundColor: tint('--diff-added', 10)
  },
  '&.cm-editor.cm-merge-a .cm-changedText, &.cm-editor .cm-deletedChunk .cm-deletedText': {
    background: tint('--diff-deleted', 30)
  },
  '&.cm-editor.cm-merge-b .cm-changedText': { background: tint('--diff-added', 30) },
  '&.cm-editor.cm-merge-a .cm-changedLineGutter, &.cm-editor .cm-deletedLineGutter': {
    background: 'var(--diff-deleted)'
  },
  '&.cm-editor.cm-merge-b .cm-changedLineGutter': { background: 'var(--diff-added)' },
  '&.cm-editor .cm-collapsedLines': {
    color: 'var(--muted-foreground)',
    background: 'var(--sidebar)',
    fontFamily: 'var(--font-sans)'
  }
})

export const readOnlyExtensions = (fontSize: number, wrap: boolean, showLineNumbers: boolean): Extension => [
  viewExtensions(fontSize, wrap, showLineNumbers),
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  diffTheme
]

const readOrNull = (path: string) => ipc.readFile(path).catch(() => null)

const fileVersions = async (root: string, relativePath: string, originalPath: string | undefined) => {
  if (originalPath === undefined) return ipc.gitFileVersions(root, relativePath)
  const [original, modified] = await Promise.all([readOrNull(originalPath), readOrNull(joinPath(root, relativePath))])
  return { original, modified }
}

export const loadDiffBuffer = async (
  id: string,
  root: string,
  relativePath: string,
  path: string,
  originalPath?: string
) => {
  const existing = diffBuffers.get(id)
  if (existing) return existing
  const versions = await fileVersions(root, relativePath, originalPath)
  const raced = diffBuffers.get(id)
  if (raced) return raced
  const modified = versions.modified === null ? null : docText(versions.modified)
  const eol = lineEndingOf(versions.modified ?? '')
  const buffer: DiffBuffer = { path, original: versions.original, modified, saved: modified, eol, revision: 0 }
  diffBuffers.set(id, buffer)
  return buffer
}

const saveDiff = async (id: string) => {
  const buffer = diffBuffers.get(id)
  if (!buffer || buffer.modified === null) return
  if (useSettings.getState().formatOnSave) await formatTab(id)
  const written = buffer.modified
  if (written === null) return
  try {
    await ipc.writeFile(buffer.path, written.sliceString(0, undefined, buffer.eol))
    buffer.saved = written
    useEditor.getState().setDirty(id, isDiffUnsaved(buffer))
  } catch (error) {
    const reason = String(error)
    toast.error(t`Could not save: ${reason}`)
  }
}

const withoutWhitespace = (text: string) => text.replace(/\s+/g, '')

export const ignoringWhitespace: DiffConfig = {
  override: (a, b) =>
    diff(a, b).filter(
      (change) =>
        withoutWhitespace(a.slice(change.fromA, change.toA)) !== withoutWhitespace(b.slice(change.fromB, change.toB))
    )
}

export const diffExtensions = (id: string, fontSize: number, wrap: boolean, showLineNumbers: boolean) => {
  const buffer = diffBuffers.get(id)
  const original = readOnlyExtensions(fontSize, wrap, showLineNumbers)
  if (!buffer || buffer.modified === null) return { original, modified: original }
  const modified: Extension = [
    viewExtensions(fontSize, wrap, showLineNumbers),
    editingExtensions(id, (update) => {
      buffer.modified = update.state.doc
      useEditor.getState().setDirty(id, isDiffUnsaved(buffer))
      if (isForwarded(update)) return
      for (const view of liveViews.get(id) ?? []) if (view !== update.view) view.dispatch(forwarded(update.changes))
    }),
    diffTheme
  ]
  return { original, modified }
}

export const reloadDiffIfClean = async (id: string, root: string, relativePath: string, originalPath?: string) => {
  const buffer = diffBuffers.get(id)
  if (!buffer || useEditor.getState().dirty[id]) return
  let versions: { original: string | null; modified: string | null }
  try {
    versions = await fileVersions(root, relativePath, originalPath)
  } catch {
    return
  }
  const modified = versions.modified === null ? null : docText(versions.modified)
  const isSameSaved = modified === null ? buffer.saved === null : buffer.saved?.eq(modified) === true
  if ((versions.original === buffer.original && isSameSaved) || useEditor.getState().dirty[id]) return
  const eol = lineEndingOf(versions.modified ?? '')
  Object.assign(buffer, { original: versions.original, modified, saved: modified, eol, revision: buffer.revision + 1 })
  for (const listener of diffListeners) listener()
}

const saveTab = (tab: EditorTab) => (tab.kind === 'diff' ? saveDiff(tab.id) : saveFile(tab.path))

// A buffer lives while some group has its tab; a slot while its own group does.
useEditor.subscribe((state, previous) => {
  if (state.groups === previous.groups) return
  const owners = new Map<string, Set<string>>()
  for (const group of state.groups) {
    for (const tab of group.tabs) owners.set(tab.id, (owners.get(tab.id) ?? new Set()).add(group.id))
  }
  for (const [path, buffer] of buffers) {
    const groupIds = owners.get(path)
    if (!groupIds) {
      buffers.delete(path)
      closeDocument(path)
    } else {
      for (const groupId of buffer.slots.keys()) if (!groupIds.has(groupId)) buffer.slots.delete(groupId)
    }
  }
  for (const id of diffBuffers.keys()) if (!owners.has(id)) diffBuffers.delete(id)
})

const groupOf = (groupId: string) => useEditor.getState().groups.find((group) => group.id === groupId)

const refsOf = (groupId: string, tabs: ReadonlyArray<EditorTab>): Array<TabRef> =>
  tabs.map((tab) => ({ groupId, tabId: tab.id }))

// Only the last open copy of a dirty document asks; a copy closing while another stays open never does.
const requestClose = (targets: ReadonlyArray<TabRef>) => {
  const { groups, dirty, removeTabs, setClosing } = useEditor.getState()
  const isTarget = (groupId: string, tabId: string) =>
    targets.some((target) => target.groupId === groupId && target.tabId === tabId)
  const kept = new Set(
    groups.flatMap((group) => group.tabs.filter((tab) => !isTarget(group.id, tab.id)).map((tab) => tab.id))
  )
  const unsaved = groups
    .flatMap((group) => group.tabs.filter((tab) => isTarget(group.id, tab.id)))
    .filter(
      (tab, index, all) => dirty[tab.id] && !kept.has(tab.id) && all.findIndex((other) => other.id === tab.id) === index
    )
  if (unsaved.length === 0) removeTabs(targets)
  else setClosing({ targets: [...targets], unsaved })
}

export const discardAndClose = (request: CloseRequest) => {
  useEditor.getState().setClosing(null)
  useEditor.getState().removeTabs(request.targets)
}

// A save that fails, or typing during it, leaves its tab open. A dirty copy the dialog never asked about still closes.
export const saveAndClose = async (request: CloseRequest) => {
  useEditor.getState().setClosing(null)
  await Promise.all(request.unsaved.map(saveTab))
  const { dirty, removeTabs } = useEditor.getState()
  const asked = new Set(request.unsaved.map((tab) => tab.id))
  removeTabs(request.targets.filter((target) => !(asked.has(target.tabId) && dirty[target.tabId])))
}

export const closeTab = (ref: TabRef) => requestClose([ref])

const hasUnsavedTabs = () => Object.values(useEditor.getState().dirty).some(Boolean)

export const unsavedTabs = () => {
  const { groups, dirty } = useEditor.getState()
  return groups
    .flatMap((group) => group.tabs)
    .filter((tab, index, all) => dirty[tab.id] && all.findIndex((other) => other.id === tab.id) === index)
}

// True when nothing is left unsaved; a save that fails keeps its tab dirty.
export const saveUnsavedTabs = async () => {
  await Promise.all(unsavedTabs().map(saveTab))
  return !hasUnsavedTabs()
}

export const closeOthers = (ref: TabRef) =>
  requestClose(refsOf(ref.groupId, groupOf(ref.groupId)?.tabs.filter((tab) => tab.id !== ref.tabId) ?? []))

export const closeSaved = (groupId: string) => {
  const { dirty } = useEditor.getState()
  requestClose(refsOf(groupId, groupOf(groupId)?.tabs.filter((tab) => !dirty[tab.id]) ?? []))
}

export const closeAll = (groupId: string) => requestClose(refsOf(groupId, groupOf(groupId)?.tabs ?? []))

export const copyPath = (tab: EditorTab) => void copyToClipboard(tab.path, t`Path`)

export const copyRelativePath = (tab: EditorTab) => void copyToClipboard(displayPath(tab.path), t`Relative path`)

export const revealTab = (tab: EditorTab) => revealInFinder(tab.path)

// Tabs move to the new paths; a moved file's unsaved text goes with it, though its undo history does not.
export const followMovedFiles = (moves: ReadonlyArray<MovedPath>) => {
  const { dirty, retargetTabs } = useEditor.getState()
  for (const [path, buffer] of buffers) {
    const target = movedPath(path, moves)
    const doc = docOf(buffer)
    if (target !== path && doc && dirty[path]) carried.set(target, doc)
  }
  for (const [id, buffer] of [...diffBuffers]) {
    const target = movedPath(buffer.path, moves)
    if (target === buffer.path) continue
    diffBuffers.delete(id)
    diffBuffers.set(`diff:${target}`, { ...buffer, path: target })
  }
  retargetTabs(moves)
}

export const tabsUnder = (paths: ReadonlyArray<string>) =>
  useEditor
    .getState()
    .groups.flatMap((group) =>
      group.tabs
        .filter((tab) => paths.some((path) => isInside(path, tab.path)))
        .map((tab) => ({ groupId: group.id, tabId: tab.id }))
    )

const moveTab = (from: TabRef, to: TabDestination) => {
  moveSlot(from.tabId, from.groupId, to.groupId)
  useEditor.getState().transferTab(from, to, 'move')
}

// With two groups the copy goes into the other one, whichever side was asked for.
export const splitTab = (ref: TabRef, side: DropSide) => {
  const { groups, transferTab } = useEditor.getState()
  const other = groups.find((group) => group.id !== ref.groupId)
  if (groups.length >= MAX_EDITOR_GROUPS && other) transferTab(ref, { groupId: other.id }, 'copy')
  else transferTab(ref, { groupId: newGroupId(), side }, 'copy')
}

type EdgeTarget = { kind: 'existing'; groupId: string } | { kind: 'new'; side: DropSide }

// The group on that side, or a new one; null when the tab would land where it already is.
const edgeTarget = (from: TabRef, side: DropSide): EdgeTarget | null => {
  const { groups } = useEditor.getState()
  if (groups.length < MAX_EDITOR_GROUPS) {
    return (groupOf(from.groupId)?.tabs.length ?? 0) > 1 ? { kind: 'new', side } : null
  }
  const target = side === 'left' ? groups[0] : groups.at(-1)
  return target && target.id !== from.groupId ? { kind: 'existing', groupId: target.id } : null
}

type DropHit = Pick<TabDrag, 'target' | 'overlay' | 'marker'>

const NO_HIT: DropHit = { target: null, overlay: null, marker: null }

const insertMarker = (row: Element, others: ReadonlyArray<Element>, index: number): Box => {
  const rowBox = boxOf(row)
  const after = others[index]?.getBoundingClientRect()
  const before = others[index - 1]?.getBoundingClientRect()
  const x = after?.left ?? before?.right ?? rowBox.left
  return { left: x - 1, top: rowBox.top, width: 2, height: rowBox.height }
}

const hitAt = (from: TabRef, x: number, y: number): DropHit => {
  const element = document.elementFromPoint(x, y)
  const panel = element?.closest('[data-editor-panel]')
  if (!element || !panel) return NO_HIT
  const row = element.closest<HTMLElement>('[data-tab-row]')
  const rowGroupId = row?.dataset.tabRow
  if (row && rowGroupId) {
    const isOwnRow = rowGroupId === from.groupId
    const others = [...row.querySelectorAll<HTMLElement>('[data-tab-id]')].filter(
      (tab) => !(isOwnRow && tab.dataset.tabId === from.tabId)
    )
    const index = others.filter((tab) => {
      const box = tab.getBoundingClientRect()
      return box.left + box.width / 2 < x
    }).length
    const marker = isOwnRow ? null : insertMarker(row, others, index)
    return { target: { kind: 'row', groupId: rowGroupId, index }, overlay: null, marker }
  }
  const panelBox = boxOf(panel)
  const zone = dropZoneAt(panelBox, x)
  if (zone !== 'center') {
    const to = edgeTarget(from, zone)
    if (!to) return NO_HIT
    const pane = to.kind === 'existing' ? panel.querySelector(`[data-editor-group="${to.groupId}"]`) : null
    return { target: { kind: 'split', side: zone }, overlay: pane ? boxOf(pane) : halfOf(panelBox, zone), marker: null }
  }
  const pane = element.closest<HTMLElement>('[data-editor-group]')
  const groupId = pane?.dataset.editorGroup
  if (!pane || !groupId || groupId === from.groupId) return NO_HIT
  return { target: { kind: 'group', groupId }, overlay: boxOf(pane), marker: null }
}

const indexIn = (ref: TabRef) => groupOf(ref.groupId)?.tabs.findIndex((tab) => tab.id === ref.tabId) ?? -1

const dropTab = (from: TabRef, target: DragTarget | null, startIndex: number) => {
  if (target === null) {
    if (indexIn(from) !== startIndex) moveTab(from, { groupId: from.groupId, index: startIndex })
    return
  }
  switch (target.kind) {
    case 'row':
      if (target.groupId !== from.groupId) moveTab(from, { groupId: target.groupId, index: target.index })
      return
    case 'group':
      moveTab(from, { groupId: target.groupId })
      return
    case 'split': {
      const to = edgeTarget(from, target.side)
      if (to?.kind === 'existing') moveTab(from, { groupId: to.groupId })
      else if (to?.kind === 'new') moveTab(from, { groupId: newGroupId(), side: to.side })
    }
  }
}

// Within its own row the tab moves live; every other drop waits for the release.
export const startTabDrag = (down: PointerStart, from: TabRef) => {
  const tab = groupOf(from.groupId)?.tabs.find((item) => item.id === from.tabId)
  if (!tab) return
  const startIndex = indexIn(from)
  const { setDrag } = useEditor.getState()
  let hit = NO_HIT
  trackPointerDrag(down, {
    onMove: (event) => {
      hit = hitAt(from, event.clientX, event.clientY)
      const { target } = hit
      if (target?.kind === 'row' && target.groupId === from.groupId && indexIn(from) !== target.index) {
        moveTab(from, { groupId: from.groupId, index: target.index })
      }
      setDrag({ from, tab, startIndex, ...hit, x: event.clientX, y: event.clientY })
    },
    onDrop: () => {
      setDrag(null)
      dropTab(from, hit.target, startIndex)
    },
    onCancel: () => {
      setDrag(null)
      dropTab(from, null, startIndex)
    }
  })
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
    const group = useEditor.getState().focusedGroupId
    const host =
      target?.closest<HTMLElement>('.cm-editor') ??
      document.querySelector<HTMLElement>(`[data-editor-group="${group}"] .cm-editor`)
    const view = host ? EditorView.findFromDOM(host) : null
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

export const formatActiveTab = withActiveTab((tab) => (isRemotePath(tab.path) ? refuseOnRemote() : formatTab(tab.id)))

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
  {
    id: 'editor.save',
    title: msg`Save`,
    category: 'Editor',
    defaultKeys: keys('Meta+KeyS'),
    when: 'editor',
    run: withActiveTab(saveTab)
  },
  {
    id: 'editor.format',
    title: msg`Format document`,
    category: 'Editor',
    defaultKeys: keys('Alt+Shift+KeyF'),
    when: 'editor',
    run: formatActiveTab
  },
  {
    id: 'editor.closeTab',
    title: msg`Close tab`,
    category: 'Editor',
    defaultKeys: keys('Meta+KeyW'),
    when: 'editor',
    run: closeInEditor
  },
  tabCommand('editor.closeOthers', msg`Close other tabs`, 'Alt+Meta+KeyT', (_tab, ref) => closeOthers(ref)),
  // ⌘R U and ⌘R W join these once two-step keys exist.
  tabCommand('editor.closeSaved', msg`Close saved tabs`, 'Meta+KeyR KeyU', (_tab, ref) => closeSaved(ref.groupId)),
  tabCommand('editor.closeAll', msg`Close all tabs`, 'Meta+KeyR KeyW', (_tab, ref) => closeAll(ref.groupId)),
  tabCommand('editor.copyPath', msg`Copy path`, 'Alt+Meta+KeyC', copyPath),
  tabCommand('editor.copyRelativePath', msg`Copy relative path`, 'Alt+Shift+Meta+KeyC', copyRelativePath),
  tabCommand('editor.revealInFinder', msg`Reveal in Finder`, 'Alt+Meta+KeyR', revealTab),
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
    run: onEditorView(openSearchPanel)
  },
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
  selectionCommand('editor.showCompletions', msg`Show completions`, 'Ctrl+Space', startCompletion),
  selectionCommand('editor.expandSelection', msg`Expand selection`, 'Meta+KeyI', selectParentSyntax),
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
