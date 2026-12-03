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
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword], color: 'var(--code-keyword)' },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--code-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--code-number)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
  { tag: [tags.typeName, tags.className, tags.tagName, tags.namespace], color: 'var(--code-type)' },
  { tag: [tags.attributeName, tags.propertyName], color: 'var(--code-function)' },
  { tag: [tags.heading], color: 'var(--code-keyword)', fontWeight: 'bold' },
  { tag: [tags.link, tags.url], color: 'var(--code-string)', textDecoration: 'underline' }
])

const editorTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--background)', color: 'var(--foreground)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'var(--background)', color: 'var(--muted-foreground)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'color-mix(in oklch, var(--accent) 45%, transparent)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--foreground)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--code-selection) !important'
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--primary)', borderLeftWidth: '2px' },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in oklch, var(--code-selection) 50%, transparent)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--accent)', outline: '1px solid var(--border)' },
  '.cm-panels': { backgroundColor: 'var(--sidebar)', color: 'var(--foreground)', borderColor: 'var(--border)' },
  '.cm-textfield': { backgroundColor: 'var(--background)', border: '1px solid var(--input)', borderRadius: '4px' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--secondary)', border: '1px solid var(--border)' },
  '.cm-tooltip': { backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)', borderColor: 'var(--border)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--foreground)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--muted)', border: 'none', color: 'var(--muted-foreground)' }
})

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

const baseExtensions = (path: string, fontSize: number, wrap: boolean): Extension => [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(highlightStyle),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  editorTheme,
  languageCompartment.of([]),
  fontCompartment.of(fontTheme(fontSize)),
  wrapCompartment.of(wrapExtension(wrap)),
  keymap.of([
    { key: 'Mod-s', preventDefault: true, run: () => (void saveFile(path), true) },
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    indentWithTab
  ]),
  EditorView.updateListener.of((update) => {
    if (!update.docChanged) return
    const buffer = buffers.get(path)
    if (!buffer) return
    buffer.state = update.state
    useEditor.getState().setDirty(path, update.state.doc.toString() !== buffer.saved)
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
