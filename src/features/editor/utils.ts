import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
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
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { type DiffConfig, diff } from '@codemirror/merge'
import {
  highlightSelectionMatches,
  openSearchPanel,
  searchKeymap,
  selectNextOccurrence,
  selectSelectionMatches
} from '@codemirror/search'
import { Compartment, EditorState, type Extension } from '@codemirror/state'
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
  ViewPlugin
} from '@codemirror/view'
import { LanguageDescription, LanguageSupport, LRLanguage } from '@codemirror/language'
import { styleTags, tags } from '@lezer/highlight'
import { toast } from 'sonner'

import { formatDocument } from '@/features/formatter/utils'
import { isDarkTheme, useSettings } from '@/features/settings/store'
import { registerCommands, useShortcuts } from '@/features/shortcuts/store'
import type { Command, CommandRun } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'

import { useEditor } from './store'
import type { EditorReveal, EditorTab } from './types'

type Buffer = { state: EditorState; saved: string }

const buffers = new Map<string, Buffer>()

// The view showing each tab's document, so format and save edit it in a transaction that keeps undo and cursor.
const liveViews = new Map<string, EditorView>()

let pendingReveal: (EditorReveal & { path: string }) | null = null

const applyReveal = (view: EditorView, { line, column, length }: EditorReveal) => {
  const { doc } = view.state
  const target = doc.line(Math.min(Math.max(line, 1), doc.lines))
  const from = Math.min(target.from + column, target.to)
  const to = Math.min(from + length, target.to)
  view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) })
  view.focus()
}

const trackView = (tabId: string) =>
  ViewPlugin.define((view) => {
    liveViews.set(tabId, view)
    if (pendingReveal?.path === tabId) {
      const reveal = pendingReveal
      pendingReveal = null
      // A plugin may not dispatch while the view is being set up.
      requestAnimationFrame(() => applyReveal(view, reveal))
    }
    return {
      destroy: () => {
        if (liveViews.get(tabId) === view) liveViews.delete(tabId)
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
  if (state.theme !== previous.theme) schemedViews.forEach(syncScheme)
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

const editorTheme = EditorView.theme(
  {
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
    '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--code-selection) 50%, transparent)' },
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
  }
)

export const fontTheme = (size: number) => EditorView.theme({ '&': { fontSize: `${size}px` } })

export const wrapExtension = (wrap: boolean): Extension => (wrap ? EditorView.lineWrapping : [])

const currentText = (tabId: string) =>
  liveViews.get(tabId)?.state.doc.toString() ??
  buffers.get(tabId)?.state.doc.toString() ??
  diffBuffers.get(tabId)?.modified ??
  null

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
  const view = liveViews.get(tabId)
  const file = buffers.get(tabId)
  const diff = diffBuffers.get(tabId)
  if (view) {
    view.dispatch({ changes })
  } else if (file) {
    file.state = file.state.update({ changes }).state
    useEditor.getState().setDirty(tabId, text !== file.saved)
  } else if (diff) {
    diff.modified = text
    useEditor.getState().setDirty(tabId, text !== diff.saved)
  }
}

const projectRootOf = (path: string) =>
  useWorkspace
    .getState()
    .projects.filter((project) => path.startsWith(`${project.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0]?.path ?? null

export const formatTab = async (tabId: string) => {
  const tab = useEditor.getState().tabs.find((item) => item.id === tabId)
  if (!tab) return
  const root = tab.kind === 'diff' ? tab.root : projectRootOf(tab.path)
  const text = currentText(tabId)
  if (!root || text === null) return
  const formatted = await formatDocument(root, tab.path, text)
  // Typing during a slow formatter wins over its output.
  if (formatted === null || currentText(tabId) !== text) return
  replaceText(tabId, formatted)
}

export const saveFile = async (path: string) => {
  const buffer = buffers.get(path)
  if (!buffer) return
  if (useSettings.getState().formatOnSave) await formatTab(path)
  const text = buffer.state.doc.toString()
  try {
    await ipc.writeFile(path, text)
    buffer.saved = text
    useEditor.getState().setDirty(path, false)
  } catch (error) {
    toast.error(`Could not save: ${String(error)}`)
  }
}

const viewExtensions = (fontSize: number, wrap: boolean): Extension => [
  lineNumbers(),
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

const editingExtensions = (tabId: string, onChange: (state: EditorState) => void): Extension => [
  history(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  trackView(tabId),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    // ⌘F is the registry's `editor.find`, so a rebinding moves it.
    ...searchKeymap.filter((binding) => binding.key !== 'Mod-f'),
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    indentWithTab
  ]),
  EditorView.updateListener.of((update) => {
    if (update.docChanged) onChange(update.state)
  })
]

const baseExtensions = (path: string, fontSize: number, wrap: boolean): Extension => [
  viewExtensions(fontSize, wrap),
  editingExtensions(path, (state) => {
    const buffer = buffers.get(path)
    if (!buffer) return
    buffer.state = state
    useEditor.getState().setDirty(path, state.doc.toString() !== buffer.saved)
  })
]

export const loadBuffer = async (path: string, fontSize: number, wrap: boolean) => {
  const existing = buffers.get(path)
  if (existing) return existing
  const text = await ipc.readFile(path)
  const buffer: Buffer = {
    state: EditorState.create({ doc: text, extensions: baseExtensions(path, fontSize, wrap) }),
    saved: text
  }
  buffers.set(path, buffer)
  return buffer
}

export const rememberState = (path: string, state: EditorState) => {
  const buffer = buffers.get(path)
  if (buffer) buffer.state = state
}

export const dropBuffer = (path: string) => buffers.delete(path)

export const revealInFile = (path: string, reveal: EditorReveal) => {
  const view = liveViews.get(path)
  useEditor.getState().openFile(path)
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

export const reloadIfClean = async (path: string, view: EditorView | null) => {
  const buffer = buffers.get(path)
  if (!buffer || useEditor.getState().dirty[path]) return
  let text: string
  try {
    text = await ipc.readFile(path)
  } catch {
    return
  }
  if (text === buffer.saved) return
  buffer.saved = text
  const change = { from: 0, to: buffer.state.doc.length, insert: text }
  if (view && useEditor.getState().activePath === path) {
    view.dispatch({ changes: change })
  } else {
    buffer.state = buffer.state.update({ changes: change }).state
  }
  useEditor.getState().setDirty(path, false)
}

export const isOpenBuffer = (path: string) => buffers.has(path)

// `modified` is null when the file was deleted from the work tree; such a diff is read-only.
type DiffBuffer = { path: string; original: string | null; modified: string | null; saved: string | null }

const diffBuffers = new Map<string, DiffBuffer>()

const tint = (token: string, percent: number) => `color-mix(in srgb, var(${token}) ${percent}%, transparent)`

// `&.cm-editor` adds a class so these beat the merge package's light and dark base themes.
const diffTheme = EditorView.theme(
  {
    '&.cm-editor.cm-merge-a .cm-changedLine, &.cm-editor .cm-deletedChunk': {
      backgroundColor: tint('--git-deleted', 10)
    },
    '&.cm-editor.cm-merge-b .cm-changedLine, &.cm-editor .cm-inlineChangedLine': {
      backgroundColor: tint('--git-added', 10)
    },
    '&.cm-editor.cm-merge-a .cm-changedText, &.cm-editor .cm-deletedChunk .cm-deletedText': {
      background: tint('--git-deleted', 30)
    },
    '&.cm-editor.cm-merge-b .cm-changedText': { background: tint('--git-added', 30) },
    '&.cm-editor.cm-merge-a .cm-changedLineGutter, &.cm-editor .cm-deletedLineGutter': {
      background: 'var(--git-deleted)'
    },
    '&.cm-editor.cm-merge-b .cm-changedLineGutter': { background: 'var(--git-added)' },
    '&.cm-editor .cm-collapsedLines': {
      color: 'var(--muted-foreground)',
      background: 'var(--sidebar)',
      fontFamily: 'var(--font-sans)'
    }
  }
)

const readOnlyExtensions = (fontSize: number, wrap: boolean): Extension => [
  viewExtensions(fontSize, wrap),
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
  diffTheme
]

export const loadDiffBuffer = async (id: string, root: string, relativePath: string, path: string) => {
  const existing = diffBuffers.get(id)
  if (existing) return existing
  const versions = await ipc.gitFileVersions(root, relativePath)
  const buffer: DiffBuffer = { path, ...versions, saved: versions.modified }
  diffBuffers.set(id, buffer)
  return buffer
}

export const saveDiff = async (id: string) => {
  const buffer = diffBuffers.get(id)
  if (!buffer || buffer.modified === null) return
  if (useSettings.getState().formatOnSave) await formatTab(id)
  const text = buffer.modified
  try {
    await ipc.writeFile(buffer.path, text)
    buffer.saved = text
    useEditor.getState().setDirty(id, false)
  } catch (error) {
    toast.error(`Could not save: ${String(error)}`)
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

export const diffExtensions = (id: string, fontSize: number, wrap: boolean) => {
  const buffer = diffBuffers.get(id)
  const original = readOnlyExtensions(fontSize, wrap)
  if (!buffer || buffer.modified === null) return { original, modified: original }
  const modified: Extension = [
    viewExtensions(fontSize, wrap),
    editingExtensions(id, (state) => {
      buffer.modified = state.doc.toString()
      useEditor.getState().setDirty(id, buffer.modified !== buffer.saved)
    }),
    diffTheme
  ]
  return { original, modified }
}

export const dropDiffBuffer = (id: string) => diffBuffers.delete(id)

export const reloadDiffIfClean = async (id: string, root: string, relativePath: string) => {
  const buffer = diffBuffers.get(id)
  if (!buffer || useEditor.getState().dirty[id]) return false
  let versions: { original: string | null; modified: string | null }
  try {
    versions = await ipc.gitFileVersions(root, relativePath)
  } catch {
    return false
  }
  if (versions.original === buffer.original && versions.modified === buffer.saved) return false
  Object.assign(buffer, versions, { saved: versions.modified })
  return true
}

const saveTab = (tab: EditorTab) => (tab.kind === 'diff' ? saveDiff(tab.id) : saveFile(tab.path))

export const discardTab = (tab: EditorTab) => {
  if (tab.kind === 'diff') dropDiffBuffer(tab.id)
  else dropBuffer(tab.path)
  useEditor.getState().closeTab(tab.id)
}

export const saveAndCloseTab = async (tab: EditorTab) => {
  await saveTab(tab)
  if (!useEditor.getState().dirty[tab.id]) discardTab(tab)
}

export const closeEditorTab = (tab: EditorTab) => {
  if (useEditor.getState().dirty[tab.id]) useEditor.getState().setClosing(tab.id)
  else discardTab(tab)
}

const cycleTab = (step: 1 | -1) => {
  const { tabs, activeId, setActive } = useEditor.getState()
  const index = tabs.findIndex((tab) => tab.id === activeId)
  const next = tabs.at((index + step) % tabs.length)
  if (next) setActive(next.id)
}

const onEditorView =
  (command: (view: EditorView) => boolean) =>
  ({ target }: CommandRun) => {
    const host =
      target?.closest<HTMLElement>('.cm-editor') ??
      document.querySelector<HTMLElement>('[data-shortcut-context="editor"] .cm-editor')
    const view = host ? EditorView.findFromDOM(host) : null
    if (view) command(view)
  }

// The defaults are CodeMirror's own keys, so the editor acts as before now that the registry takes them first.
const selectionCommand = (
  id: string,
  title: string,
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

const withActiveTab = (action: (tab: EditorTab) => unknown) => () => {
  const { tabs, activeId } = useEditor.getState()
  const tab = tabs.find((item) => item.id === activeId)
  if (tab) void action(tab)
}

registerCommands([
  {
    id: 'editor.quickOpen',
    title: 'Go to file',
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
    title: 'Save',
    category: 'Editor',
    defaultKeys: keys('Meta+KeyS'),
    when: 'editor',
    run: withActiveTab(saveTab)
  },
  {
    id: 'editor.format',
    title: 'Format document',
    category: 'Editor',
    defaultKeys: keys('Alt+Shift+KeyF'),
    when: 'editor',
    run: withActiveTab((tab) => formatTab(tab.id))
  },
  {
    id: 'editor.closeTab',
    title: 'Close tab',
    category: 'Editor',
    defaultKeys: keys('Meta+KeyW'),
    when: 'editor',
    run: withActiveTab(closeEditorTab)
  },
  {
    id: 'editor.reopenClosedTab',
    title: 'Reopen closed tab',
    category: 'Editor',
    defaultKeys: keys('Shift+Meta+KeyT'),
    when: 'always',
    run: () => useEditor.getState().reopenClosed()
  },
  {
    id: 'editor.find',
    title: 'Find in file',
    category: 'Editor',
    defaultKeys: keys('Meta+KeyF'),
    when: 'editor',
    run: onEditorView(openSearchPanel)
  },
  {
    id: 'editor.previousTab',
    title: 'Previous tab',
    category: 'Editor',
    defaultKeys: keys('Shift+Meta+BracketLeft'),
    when: 'editor',
    run: () => cycleTab(-1)
  },
  {
    id: 'editor.nextTab',
    title: 'Next tab',
    category: 'Editor',
    defaultKeys: keys('Shift+Meta+BracketRight'),
    when: 'editor',
    run: () => cycleTab(1)
  },
  selectionCommand('editor.expandSelection', 'Expand selection', 'Meta+KeyI', selectParentSyntax),
  selectionCommand('editor.copyLineUp', 'Copy line up', 'Alt+Shift+ArrowUp', copyLineUp),
  selectionCommand('editor.copyLineDown', 'Copy line down', 'Alt+Shift+ArrowDown', copyLineDown),
  selectionCommand('editor.moveLineUp', 'Move line up', 'Alt+ArrowUp', moveLineUp),
  selectionCommand('editor.moveLineDown', 'Move line down', 'Alt+ArrowDown', moveLineDown),
  selectionCommand('editor.addNextOccurrence', 'Add next occurrence', 'Meta+KeyD', selectNextOccurrence),
  selectionCommand('editor.selectAllOccurrences', 'Select all occurrences', 'Shift+Meta+KeyL', selectSelectionMatches)
])
