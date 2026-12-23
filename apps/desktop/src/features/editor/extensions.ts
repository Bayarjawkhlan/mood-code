import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  HighlightStyle,
  LRLanguage,
  LanguageDescription,
  LanguageSupport,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
  syntaxHighlighting
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { diff } from '@codemirror/merge'
import type { DiffConfig } from '@codemirror/merge'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, RangeSetBuilder } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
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
import { isDarkTheme, useSettings } from '@/features/settings/store'
import { codeTokenStyles } from './constants'
import { findExtension } from './find'
import { indentText, parseRulers } from './indentation'
import type { FileIndent } from './indentation'
import { pasteIndentation } from './paste'
import { selectionSteps } from './selection-steps'

const LIBRARY_FIND_KEYS = new Set<string | undefined>(['Mod-f', 'F3', 'Mod-g', 'Mod-Alt-g', 'Escape'])

export const languageCompartment = new Compartment()
export const fontCompartment = new Compartment()
export const wrapCompartment = new Compartment()
export const indentCompartment = new Compartment()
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
  const hasNewThemes = state.userThemes !== previous.userThemes || state.pluginThemes !== previous.pluginThemes
  if (state.theme !== previous.theme || hasNewThemes) schemedViews.forEach(syncScheme)
  if (state.codeFontFamily !== previous.codeFontFamily) {
    // A font set through a CSS variable resizes no element CodeMirror observes, so its cached glyph widths go stale.
    const measure = () => schemedViews.forEach((view) => view.requestMeasure())
    measure()
    void document.fonts.ready.then(measure)
  }
})

export const highlightStyle = HighlightStyle.define([
  ...codeTokenStyles,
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
  '&.cm-focused': { outline: 'none' },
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

// 6px is the space CodeMirror leaves before the text of a line.
const rulerTheme = (columns: ReadonlyArray<number>) =>
  EditorView.theme({
    '.cm-content': {
      backgroundImage: columns.map(() => 'linear-gradient(var(--border), var(--border))').join(', '),
      backgroundPosition: columns.map((column) => `calc(${column}ch + 6px) 0`).join(', '),
      backgroundRepeat: 'no-repeat',
      backgroundSize: '1px 100%'
    }
  })

const rulersOf = (ruler: number | null) => (ruler === null ? parseRulers(useSettings.getState().editorRulers) : [ruler])

export const indentExtension = ({ indent, tabWidth, ruler }: FileIndent): Extension => {
  const rulers = rulersOf(ruler)
  return [
    indentUnit.of(indentText(indent.size, indent)),
    EditorState.tabSize.of(tabWidth),
    rulers.length === 0 ? [] : rulerTheme(rulers)
  ]
}

export const viewExtensions = (fontSize: number, wrap: boolean, showLineNumbers = true): Extension => [
  showLineNumbers ? lineNumbers() : [],
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  foldGutter(),
  drawSelection(),
  syntaxHighlighting(highlightStyle),
  bracketMatching(),
  highlightSelectionMatches(),
  findExtension(),
  selectionSteps,
  editorTheme,
  colorScheme(),
  languageCompartment.of([]),
  fontCompartment.of(fontTheme(fontSize)),
  wrapCompartment.of(wrapExtension(wrap))
]

const ownHistory: Extension = [history(), keymap.of(historyKeymap)]

export const editingKeys = (onChange: (update: ViewUpdate) => void, undo = ownHistory): Extension => [
  undo,
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  pasteIndentation,
  highlightCursorLine,
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    // The find bar and Go to line are ours; of CodeMirror's own search only the selection commands stay.
    ...searchKeymap.filter(({ key }) => !LIBRARY_FIND_KEYS.has(key)),
    ...foldKeymap,
    // ⌃Space is the registry's `editor.showCompletions`.
    ...completionKeymap.filter((binding) => binding.key !== 'Ctrl-Space'),
    indentWithTab
  ]),
  EditorView.updateListener.of((update) => {
    if (update.docChanged) onChange(update)
  })
]

export const plainEditorExtensions = (
  fontSize: number,
  wrap: boolean,
  onChange: (update: ViewUpdate) => void,
  showLineNumbers = false
): Extension => [viewExtensions(fontSize, wrap, showLineNumbers), editingKeys(onChange)]

// lang-rust tags `tokio::fs::read(` and the names a `use` line imports as plain variables.
const STYLE_OVERRIDES: Partial<Record<string, ReturnType<typeof styleTags>>> = {
  Rust: styleTags({
    'CallExpression/ScopedIdentifier/Identifier': tags.function(tags.variableName),
    'UseDeclaration/ScopedIdentifier/BoundIdentifier UseList/BoundIdentifier UseList/ScopedIdentifier/BoundIdentifier':
      tags.typeName
  })
}

const restyled = new Map<string, LanguageSupport>()

const languageFor = (path: string, name?: string) =>
  name === undefined
    ? LanguageDescription.matchFilename(languages, path.split('/').pop() ?? path)
    : (languages.find((language) => language.name === name) ?? null)

export const LANGUAGE_NAMES = languages.map((language) => language.name).toSorted((a, b) => a.localeCompare(b))

// Null for plain text.
export const languageNameOf = (path: string, chosen?: string) => languageFor(path, chosen)?.name ?? null

// Grammars are separate chunks, so a language downloads the first time a file of that type opens.
export const loadLanguage = async (path: string, name?: string) => {
  const description = languageFor(path, name)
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

const tint = (token: string, percent: number) => `color-mix(in srgb, var(${token}) ${percent}%, transparent)`

// `&.cm-editor` adds a class so these beat the merge package's light and dark base themes.
export const diffTheme = EditorView.theme({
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
  '&.cm-editor .cm-deletedChunk .cm-chunkButtons': { position: 'sticky', float: 'right', right: '8px', zIndex: '1' },
  '&.cm-editor .cm-chunk-choice': {
    margin: '2px 0 0 4px',
    padding: '0 6px',
    borderRadius: '3px',
    border: '1px solid var(--border)',
    background: 'var(--background)',
    color: 'var(--foreground)',
    fontFamily: 'var(--font-sans)',
    fontSize: '11px',
    lineHeight: '18px'
  },
  '&.cm-editor .cm-chunk-choice:hover': { background: 'var(--accent)' },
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

const withoutWhitespace = (text: string) => text.replace(/\s+/g, '')

export const ignoringWhitespace: DiffConfig = {
  override: (a, b) =>
    diff(a, b).filter(
      (change) =>
        withoutWhitespace(a.slice(change.fromA, change.toA)) !== withoutWhitespace(b.slice(change.fromB, change.toB))
    )
}
