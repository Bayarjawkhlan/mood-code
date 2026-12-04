import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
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
  rectangularSelection
} from '@codemirror/view'
import { LanguageDescription } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { toast } from 'sonner'

import { ipc } from '@/lib/ipc'

import { useEditor } from './store'

type Buffer = { state: EditorState; saved: string }

const buffers = new Map<string, Buffer>()

export const languageCompartment = new Compartment()
export const fontCompartment = new Compartment()
export const wrapCompartment = new Compartment()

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
    '.cm-foldPlaceholder': { backgroundColor: 'var(--muted)', border: 'none', color: 'var(--muted-foreground)' }
  },
  { dark: true }
)

export const fontTheme = (size: number) => EditorView.theme({ '&': { fontSize: `${size}px` } })

export const wrapExtension = (wrap: boolean): Extension => (wrap ? EditorView.lineWrapping : [])

export const saveFile = async (path: string) => {
  const buffer = buffers.get(path)
  if (!buffer) return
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
  languageCompartment.of([]),
  fontCompartment.of(fontTheme(fontSize)),
  wrapCompartment.of(wrapExtension(wrap))
]

const editingExtensions = (onSave: () => void, onChange: (state: EditorState) => void): Extension => [
  history(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  keymap.of([
    { key: 'Mod-s', preventDefault: true, run: () => (onSave(), true) },
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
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
  editingExtensions(
    () => void saveFile(path),
    (state) => {
      const buffer = buffers.get(path)
      if (!buffer) return
      buffer.state = state
      useEditor.getState().setDirty(path, state.doc.toString() !== buffer.saved)
    }
  )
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

// Grammars are separate chunks, so a language downloads the first time a file of that type opens.
export const loadLanguage = async (path: string) => {
  const description = LanguageDescription.matchFilename(languages, path.split('/').pop() ?? path)
  return description ? description.load() : null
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

// `&.cm-editor` adds a class so these beat the merge package's dark base theme.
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
  },
  { dark: true }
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
  const text = buffer.modified
  try {
    await ipc.writeFile(buffer.path, text)
    buffer.saved = text
    useEditor.getState().setDirty(id, false)
  } catch (error) {
    toast.error(`Could not save: ${String(error)}`)
  }
}

export const diffExtensions = (id: string, fontSize: number, wrap: boolean) => {
  const buffer = diffBuffers.get(id)
  const original = readOnlyExtensions(fontSize, wrap)
  if (!buffer || buffer.modified === null) return { original, modified: original }
  const modified: Extension = [
    viewExtensions(fontSize, wrap),
    editingExtensions(
      () => void saveDiff(id),
      (state) => {
        buffer.modified = state.doc.toString()
        useEditor.getState().setDirty(id, buffer.modified !== buffer.saved)
      }
    ),
    diffTheme
  ]
  return { original, modified }
}

export const dropDiffBuffer = (id: string) => diffBuffers.delete(id)

// True when the versions on disk changed, so the view must be rebuilt.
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
