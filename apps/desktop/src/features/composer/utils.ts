import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { indentLess, indentMore, insertNewlineAndIndent } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { HighlightStyle, getIndentUnit, indentString, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import {
  Annotation,
  ChangeSet,
  EditorSelection,
  EditorState,
  Facet,
  Prec,
  RangeSetBuilder,
  StateEffect,
  StateField
} from '@codemirror/state'
import type { ChangeSpec, Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, MatchDecorator, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { t } from '@lingui/core/macro'
import { useCallback, useEffect, useRef, useState } from 'react'
import { translate } from '@/lib/i18n'
import type { ImageInput } from '@/lib/ipc'
import {
  clampCursor,
  fenceAround,
  findLanguage,
  imageToken,
  imageTokenRanges,
  isFenceOpener,
  parseFences
} from './prompt-text'
import type { Fence } from './prompt-text'
import type { ComposerAttachment, ComposerCommand, ComposerImage } from './types'

export const WHISPER_SAMPLE_RATE = 16_000

export const recallAnnotation = Annotation.define<boolean>()

const composerHighlight = HighlightStyle.define([
  { tag: tags.heading, color: 'var(--primary)', fontWeight: '600' },
  { tag: tags.strong, color: 'var(--primary)', fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--muted-foreground)' },
  { tag: tags.monospace, class: 'cm-md-code' },
  { tag: tags.link, color: 'var(--code-function)' },
  { tag: tags.url, color: 'var(--code-support)' },
  { tag: tags.quote, color: 'var(--muted-foreground)', fontStyle: 'italic' },
  { tag: [tags.processingInstruction, tags.contentSeparator], color: 'var(--muted-foreground)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--code-comment)', fontStyle: 'italic' },
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.definitionKeyword],
    color: 'var(--code-keyword)'
  },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--code-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--code-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--code-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--code-type)' },
  { tag: [tags.propertyName, tags.tagName], color: 'var(--code-variable)' },
  { tag: tags.attributeName, color: 'var(--code-attribute)' }
])

const composerTheme = EditorView.theme({
  '&': { maxHeight: '40vh', backgroundColor: 'transparent', color: 'var(--foreground)', fontSize: '14px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-sans)', lineHeight: '1.6' },
  '.cm-content': { minHeight: '3.2em', padding: '0', caretColor: 'var(--code-cursor)', userSelect: 'text' },
  '.cm-line': { padding: '0' },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--code-cursor)', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--code-selection) !important'
  },
  '.cm-mention': { color: 'var(--code-function)' },
  '.cm-skill-chip': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '3px',
    padding: '0 5px',
    borderRadius: '5px',
    color: 'var(--ring)',
    backgroundColor: 'color-mix(in oklab, var(--ring) 14%, transparent)',
    fontWeight: '500'
  },
  '.cm-skill-chip svg': { width: '12px', height: '12px', flexShrink: '0' },
  '.cm-file-chip': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    maxWidth: '20rem',
    padding: '0 6px',
    borderRadius: '5px',
    color: 'var(--foreground)',
    backgroundColor: 'var(--muted)',
    verticalAlign: 'bottom'
  },
  '.cm-file-chip svg': { width: '12px', height: '12px', flexShrink: '0', color: 'var(--muted-foreground)' },
  '.cm-file-chip-name': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '.cm-file-chip-size': { flexShrink: '0', color: 'var(--muted-foreground)', fontSize: '0.85em' },
  '.cm-image-chip': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    maxWidth: '16rem',
    padding: '0 6px 0 2px',
    borderRadius: '5px',
    color: 'var(--foreground)',
    backgroundColor: 'var(--muted)',
    verticalAlign: 'bottom',
    cursor: 'zoom-in'
  },
  '.cm-image-chip img': { width: '16px', height: '16px', flexShrink: '0', borderRadius: '3px', objectFit: 'cover' },
  '.cm-image-chip-name': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '.cm-md-code': { color: 'var(--code-string)', fontFamily: 'var(--font-mono)', fontSize: '0.9em' },
  '.cm-line.cm-code-line': {
    padding: '0 12px',
    fontFamily: 'var(--font-mono)',
    fontSize: '12.5px',
    lineHeight: '1.6',
    backgroundColor: 'var(--muted)',
    borderLeft: '1px solid var(--border)',
    borderRight: '1px solid var(--border)',
    tabSize: '2'
  },
  '.cm-code-line .cm-md-code': { color: 'inherit', fontSize: 'inherit' },
  '.cm-code-header': {
    display: 'flex',
    padding: '5px 6px 3px',
    backgroundColor: 'var(--muted)',
    border: '1px solid var(--border)',
    borderBottom: 'none',
    borderRadius: '8px 8px 0 0'
  },
  '.cm-code-footer': {
    height: '7px',
    backgroundColor: 'var(--muted)',
    border: '1px solid var(--border)',
    borderTop: 'none',
    borderRadius: '0 0 8px 8px'
  },
  '.cm-code-lang': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    height: '20px',
    padding: '0 6px',
    border: 'none',
    borderRadius: '5px',
    fontFamily: 'var(--font-sans)',
    fontSize: '11.5px',
    color: 'var(--muted-foreground)',
    backgroundColor: 'color-mix(in oklab, var(--foreground) 7%, transparent)'
  },
  'button.cm-code-lang': { cursor: 'pointer' },
  'button.cm-code-lang:hover, button.cm-code-lang:focus-visible': { color: 'var(--foreground)', outline: 'none' },
  '.cm-code-lang svg': { width: '12px', height: '12px', flexShrink: '0' },
  '.cm-tooltip': {
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    boxShadow: '0 8px 24px rgb(0 0 0 / 0.35)',
    overflow: 'hidden'
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    minWidth: '20rem',
    maxWidth: '34rem',
    maxHeight: '18rem',
    padding: '4px',
    fontFamily: 'var(--font-sans)',
    fontSize: '13px'
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'baseline',
    gap: '8px',
    padding: '4px 8px',
    borderRadius: '5px',
    lineHeight: '1.5'
  },
  '.cm-tooltip-autocomplete ul li[aria-selected]': {
    backgroundColor: 'var(--accent)',
    color: 'var(--accent-foreground)'
  },
  '.cm-completionLabel': { whiteSpace: 'nowrap' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--code-function)' },
  '.cm-completionDetail': { marginLeft: '0', fontStyle: 'normal', color: 'var(--muted-foreground)' },
  '.cm-completionDescription': {
    marginLeft: 'auto',
    paddingLeft: '12px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    color: 'var(--muted-foreground)'
  }
})

// Lookbehind keeps the preceding space out of the decorated range.
const mentionDecorator = new MatchDecorator({
  regexp: /(?<=^|\s)@[^\s@]+/g,
  decoration: Decoration.mark({ class: 'cm-mention' })
})

const mentionHighlight = ViewPlugin.define(
  (view) => ({
    decorations: mentionDecorator.createDeco(view),
    update(update: ViewUpdate) {
      this.decorations = mentionDecorator.updateDeco(update, this.decorations)
    }
  }),
  { decorations: (plugin) => plugin.decorations }
)

export const commandName = (command: ComposerCommand) => command.name.replace(/^\//, '')

export const skillNames = Facet.define<ReadonlySet<string>, ReadonlySet<string>>({
  combine: (values) => values[0] ?? new Set()
})

const dismissChip = StateEffect.define<number>()

// Chips the user backspaced into, by start position, stay plain text.
const dismissedChips = StateField.define<ReadonlyArray<number>>({
  create: () => [],
  update: (value, transaction) => {
    let next = transaction.docChanged ? value.map((pos) => transaction.changes.mapPos(pos)) : value
    for (const effect of transaction.effects) if (effect.is(dismissChip)) next = [...next, effect.value]
    return next
  }
})

// Lucide's `box`, `file` and `folder` icons, drawn by hand because a CodeMirror widget is plain DOM.
const BOX_PATHS = [
  'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z',
  'm3.3 7 8.7 5 8.7-5',
  'M12 22V12'
]
const FILE_PATHS = [
  'M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z',
  'M14 2v5a1 1 0 0 0 1 1h5'
]
const FOLDER_PATHS = [
  'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'
]

const lucideIcon = (paths: Array<string>) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

class SkillChipWidget extends WidgetType {
  constructor(readonly name: string) {
    super()
  }

  eq(other: SkillChipWidget) {
    return other.name === this.name
  }

  toDOM() {
    const chip = document.createElement('span')
    chip.className = 'cm-skill-chip'
    chip.append(lucideIcon(BOX_PATHS), this.name)
    return chip
  }
}

// A chip needs the space after it, so it appears once the name is complete; deleting that space undoes it.
// A sent prompt was trimmed, so there a name may also end the text.
const CHIP_PATTERN = /(?<=^|\s)\/([\w:.-]+)(?=\s)/g
const SENT_CHIP_PATTERN = /(?<=^|\s)\/([\w:.-]+)(?=\s|$)/g

const chipDecorations = (view: EditorView) => {
  const names = view.state.facet(skillNames)
  const dismissed = view.state.field(dismissedChips)
  const builder = new RangeSetBuilder<Decoration>()
  if (names.size === 0) return builder.finish()
  for (const { from, to } of view.visibleRanges) {
    const pattern = view.state.readOnly ? SENT_CHIP_PATTERN : CHIP_PATTERN
    for (const match of view.state.sliceDoc(from, to).matchAll(pattern)) {
      const start = from + match.index
      const name = match[1] ?? ''
      if (!names.has(name) || dismissed.includes(start) || isInFence(view.state, start)) continue
      builder.add(start, start + match[0].length, Decoration.replace({ widget: new SkillChipWidget(name) }))
    }
  }
  return builder.finish()
}

const skillChipPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = chipDecorations(view)
    }

    update(update: ViewUpdate) {
      const { startState, state } = update
      if (
        update.docChanged ||
        update.viewportChanged ||
        startState.facet(skillNames) !== state.facet(skillNames) ||
        startState.field(dismissedChips) !== state.field(dismissedChips)
      ) {
        this.decorations = chipDecorations(update.view)
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none)
  }
)

const skillChips = [dismissedChips, skillChipPlugin]

// Backspace right after a chip turns it back into its `/name` text instead of deleting it.
export const unchipBackward = (view: EditorView) => {
  const { main } = view.state.selection
  if (!main.empty) return false
  let start = -1
  view.plugin(skillChipPlugin)?.decorations.between(main.head - 1, main.head, (from, to) => {
    if (to === main.head) start = from
  })
  if (start < 0) return false
  view.dispatch({ effects: dismissChip.of(start) })
  return true
}

const NO_ATTACHMENTS: ReadonlyMap<string, ComposerAttachment> = new Map()

export const attachedFiles = Facet.define<
  ReadonlyMap<string, ComposerAttachment>,
  ReadonlyMap<string, ComposerAttachment>
>({
  combine: (values) => values[0] ?? NO_ATTACHMENTS
})

export const attachmentToken = (path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`)

const FILE_TOKEN = /(?<=^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g

const tokenPath = (match: RegExpMatchArray) => match[1] ?? match[2] ?? ''

export const tokenPaths = (text: string) => new Set(Array.from(text.matchAll(FILE_TOKEN), tokenPath))

export const replaceAttachmentTokens = (
  text: string,
  attachments: Array<ComposerAttachment>,
  replace: (attachment: ComposerAttachment) => string
) => {
  if (attachments.length === 0) return text
  const byPath = new Map(attachments.map((attachment) => [attachment.path, attachment]))
  return text.replace(FILE_TOKEN, (token: string, quoted?: string, bare?: string) => {
    const attachment = byPath.get(quoted ?? bare ?? '')
    return attachment ? replace(attachment) : token
  })
}

const SIZE_UNITS = ['KB', 'MB', 'GB', 'TB']

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${SIZE_UNITS[unit]}`
}

type ChipFile = Omit<ComposerAttachment, 'size'> & { size: number | null }

class FileChipWidget extends WidgetType {
  constructor(readonly attachment: ChipFile) {
    super()
  }

  eq(other: FileChipWidget) {
    return other.attachment.path === this.attachment.path && other.attachment.size === this.attachment.size
  }

  toDOM() {
    const { path, name, isDir, size } = this.attachment
    const chip = document.createElement('span')
    chip.className = 'cm-file-chip'
    chip.title = path
    const label = document.createElement('span')
    label.className = 'cm-file-chip-name'
    label.textContent = name
    chip.append(lucideIcon(isDir ? FOLDER_PATHS : FILE_PATHS), label)
    if (!isDir && size !== null) {
      const sizeLabel = document.createElement('span')
      sizeLabel.className = 'cm-file-chip-size'
      sizeLabel.textContent = formatSize(size)
      chip.append(sizeLabel)
    }
    return chip
  }
}

// A sent prompt keeps only the mention, so any token that names a path shows as a chip there.
const sentFile = (path: string): ChipFile | undefined =>
  /[./]/.test(path)
    ? { path, name: path.replace(/\/+$/, '').split('/').pop() ?? path, isDir: path.endsWith('/'), size: null }
    : undefined

const fileChipDecorations = (view: EditorView) => {
  const attached = view.state.facet(attachedFiles)
  const isSent = view.state.readOnly
  const builder = new RangeSetBuilder<Decoration>()
  if (attached.size === 0 && !isSent) return builder.finish()
  for (const { from, to } of view.visibleRanges) {
    for (const match of view.state.sliceDoc(from, to).matchAll(FILE_TOKEN)) {
      const path = tokenPath(match)
      const attachment = isSent ? sentFile(path) : attached.get(path)
      const start = from + match.index
      if (!attachment || isInFence(view.state, start)) continue
      builder.add(start, start + match[0].length, Decoration.replace({ widget: new FileChipWidget(attachment) }))
    }
  }
  return builder.finish()
}

const fileChips = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = fileChipDecorations(view)
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        update.startState.facet(attachedFiles) !== update.state.facet(attachedFiles)
      ) {
        this.decorations = fileChipDecorations(update.view)
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none)
  }
)

export const deleteFileChipBackward = (view: EditorView) => {
  const { main } = view.state.selection
  if (!main.empty) return false
  let start = -1
  view.plugin(fileChips)?.decorations.between(main.head - 1, main.head, (from, to) => {
    if (to === main.head) start = from
  })
  if (start < 0) return false
  view.dispatch({
    changes: { from: start, to: main.head },
    selection: { anchor: start },
    scrollIntoView: true,
    userEvent: 'delete.backward'
  })
  return true
}

export type ComposerViewActions = {
  openImage: (id: string) => void
  pickLanguage: (fenceFrom: number, anchor: HTMLElement) => void
}

const NO_ACTIONS: ComposerViewActions = { openImage: () => {}, pickLanguage: () => {} }

export const composerActions = Facet.define<ComposerViewActions, ComposerViewActions>({
  combine: (values) => values[0] ?? NO_ACTIONS
})

export type ChipImage = { name: string; previewUrl: string }

const NO_IMAGES: ReadonlyMap<string, ChipImage> = new Map()

export const chipImages = Facet.define<ReadonlyMap<string, ChipImage>, ReadonlyMap<string, ChipImage>>({
  combine: (values) => values[0] ?? NO_IMAGES
})

class ImageChipWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly image: ChipImage
  ) {
    super()
  }

  eq(other: ImageChipWidget) {
    return other.id === this.id && other.image === this.image
  }

  toDOM(view: EditorView) {
    const chip = document.createElement('span')
    chip.className = 'cm-image-chip'
    chip.title = this.image.name
    const thumbnail = document.createElement('img')
    thumbnail.src = this.image.previewUrl
    thumbnail.alt = ''
    thumbnail.draggable = false
    const label = document.createElement('span')
    label.className = 'cm-image-chip-name'
    label.textContent = this.image.name
    chip.append(thumbnail, label)
    chip.addEventListener('mousedown', (event) => event.preventDefault())
    chip.addEventListener('click', () => view.state.facet(composerActions).openImage(this.id))
    return chip
  }
}

const imageChipDecorations = (view: EditorView) => {
  const images = view.state.facet(chipImages)
  const builder = new RangeSetBuilder<Decoration>()
  if (images.size === 0) return builder.finish()
  for (const { id, from, to } of imageTokenRanges(view.state.doc.toString())) {
    const image = images.get(id)
    if (image) builder.add(from, to, Decoration.replace({ widget: new ImageChipWidget(id, image) }))
  }
  return builder.finish()
}

const imageChips = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = imageChipDecorations(view)
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.startState.facet(chipImages) !== update.state.facet(chipImages)) {
        this.decorations = imageChipDecorations(update.view)
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none)
  }
)

export const insertImageTokens = (view: EditorView, ids: ReadonlyArray<string>, atCursor: boolean) => {
  if (ids.length === 0) return
  const text = `${ids.map(imageToken).join(' ')} `
  if (atCursor) {
    insertAtCursor(view, text)
    return
  }
  const end = view.state.doc.length
  const before = view.state.sliceDoc(end - 1, end)
  const insert = before && !/\s/.test(before) ? ` ${text}` : text
  view.dispatch({
    changes: { from: end, insert },
    selection: { anchor: end + insert.length },
    scrollIntoView: true,
    userEvent: 'input'
  })
}

export const removeImageTokens = (view: EditorView, id: string) => {
  const text = view.state.doc.toString()
  const changes = imageTokenRanges(text)
    .filter((range) => range.id === id)
    .map((range) => ({ from: range.from, to: text[range.to] === ' ' ? range.to + 1 : range.to }))
  if (changes.length > 0) view.dispatch({ changes, userEvent: 'delete' })
}

// Lucide's `chevron-down`.
const CHEVRON_PATHS = ['m6 9 6 6 6-6']

const languageLabel = (lang: string) => (lang ? (findLanguage(lang)?.name ?? lang) : t`Plain text`)

class FenceHeaderWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly isInteractive: boolean
  ) {
    super()
  }

  eq(other: FenceHeaderWidget) {
    return other.lang === this.lang && other.isInteractive === this.isInteractive
  }

  get estimatedHeight() {
    return 28
  }

  toDOM(view: EditorView) {
    const header = document.createElement('div')
    header.className = 'cm-code-header'
    const label = languageLabel(this.lang)
    if (!this.isInteractive) {
      const pill = document.createElement('span')
      pill.className = 'cm-code-lang'
      pill.textContent = label
      header.append(pill)
      return header
    }
    const pill = document.createElement('button')
    pill.type = 'button'
    pill.className = 'cm-code-lang'
    pill.setAttribute('aria-label', t`Code language: ${label}`)
    pill.append(label, lucideIcon(CHEVRON_PATHS))
    pill.addEventListener('mousedown', (event) => event.preventDefault())
    pill.addEventListener('click', () => {
      view.state.facet(composerActions).pickLanguage(view.posAtDOM(header), pill)
    })
    header.append(pill)
    return header
  }
}

class FenceFooterWidget extends WidgetType {
  eq() {
    return true
  }

  get estimatedHeight() {
    return 7
  }

  toDOM() {
    const footer = document.createElement('div')
    footer.className = 'cm-code-footer'
    return footer
  }
}

const FENCE_FOOTER = Decoration.replace({ widget: new FenceFooterWidget(), block: true })
const CODE_LINE = Decoration.line({ class: 'cm-code-line' })
const ATOMIC = Decoration.mark({})

type FenceState = { fences: Array<Fence>; decorations: DecorationSet; atomic: DecorationSet }

const fenceState = (state: EditorState): FenceState => {
  const fences = parseFences(state.doc.toString())
  const decorations: Array<Range<Decoration>> = []
  const atomic: Array<Range<Decoration>> = []
  const header = (lang: string) => new FenceHeaderWidget(lang, !state.readOnly)
  for (const fence of fences) {
    decorations.push(Decoration.replace({ widget: header(fence.lang), block: true }).range(fence.from, fence.openTo))
    for (let pos = fence.codeFrom; pos <= fence.codeTo;) {
      const line = state.doc.lineAt(pos)
      decorations.push(CODE_LINE.range(line.from))
      pos = line.to + 1
    }
    decorations.push(FENCE_FOOTER.range(fence.closeFrom, fence.to))
    atomic.push(ATOMIC.range(Math.max(0, fence.from - 1), fence.codeFrom))
    atomic.push(ATOMIC.range(fence.codeTo, fence.to < state.doc.length ? fence.to + 1 : fence.to))
  }
  return { fences, decorations: Decoration.set(decorations, true), atomic: Decoration.set(atomic, true) }
}

const fenceField = StateField.define<FenceState>({
  create: fenceState,
  update: (value, transaction) => (transaction.docChanged ? fenceState(transaction.state) : value),
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.decorations),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic)
  ]
})

const fencesOf = (state: EditorState) => state.field(fenceField, false)?.fences ?? []

const isInFence = (state: EditorState, pos: number) =>
  fencesOf(state).some((fence) => pos >= fence.from && pos <= fence.to)

const keepCursorsOffFences = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.selection && !transaction.docChanged) return transaction
  const selection = transaction.newSelection
  if (selection.ranges.some((range) => !range.empty)) return transaction
  const fences = parseFences(transaction.newDoc.toString())
  if (fences.length === 0) return transaction
  const ranges = selection.ranges.map((range) => EditorSelection.cursor(clampCursor(fences, range.head)))
  if (ranges.every((range, index) => range.head === selection.ranges[index]?.head)) return transaction
  return [transaction, { selection: EditorSelection.create(ranges, selection.mainIndex), sequential: true }]
})

const codeBlocks: Extension = [fenceField, keepCursorsOffFences]

const cursorFence = (state: EditorState) => {
  const { main } = state.selection
  return main.empty ? (fenceAround(fencesOf(state), main.head) ?? null) : null
}

const leaveFence = (view: EditorView, fence: Fence, remove?: ChangeSpec) => {
  const { doc } = view.state
  const atEnd = fence.to === doc.length
  const changes = ChangeSet.of(
    [...(remove ? [remove] : []), ...(atEnd ? [{ from: fence.to, insert: '\n' }] : [])],
    doc.length
  )
  const after = changes.mapPos(fence.to, 1)
  view.dispatch({
    changes,
    selection: { anchor: atEnd ? after : after + 1 },
    scrollIntoView: true,
    userEvent: 'input'
  })
  return true
}

const isBlank = (text: string) => text.trim() === ''

// ``` at the start of a line opens a block; in a block, Enter on a second empty last line leaves it.
export const enterInCodeBlock = (view: EditorView) => {
  const { state } = view
  const { main } = state.selection
  if (!main.empty) return false
  const line = state.doc.lineAt(main.head)
  const fence = cursorFence(state)
  if (!fence) {
    if (main.head !== line.to || !isFenceOpener(line.text)) return false
    view.dispatch({
      changes: { from: line.to, insert: '\n\n```' },
      selection: { anchor: line.to + 1 },
      scrollIntoView: true,
      userEvent: 'input'
    })
    return true
  }
  if (line.to === fence.codeTo && isBlank(line.text) && line.from > fence.codeFrom) {
    const previous = state.doc.line(line.number - 1)
    if (isBlank(previous.text)) {
      return leaveFence(view, fence, {
        from: previous.from > fence.codeFrom ? previous.from - 1 : previous.to,
        to: line.to
      })
    }
  }
  return insertNewlineAndIndent(view)
}

export const leaveCodeBlockDown = (view: EditorView) => {
  const fence = cursorFence(view.state)
  if (!fence || view.state.doc.lineAt(view.state.selection.main.head).to !== fence.codeTo) return false
  return leaveFence(view, fence)
}

// The fences are hidden, so Backspace never deletes into them: an empty block goes whole, otherwise it stops.
export const backspaceInCodeBlock = (view: EditorView) => {
  const { state } = view
  const { main } = state.selection
  if (!main.empty) return false
  for (const fence of fencesOf(state)) {
    if (main.head === fence.codeFrom) {
      if (fence.codeFrom === fence.codeTo) {
        view.dispatch({
          changes: { from: fence.from, to: fence.to },
          selection: { anchor: fence.from },
          scrollIntoView: true,
          userEvent: 'delete.backward'
        })
      }
      return true
    }
    if (fence.to < state.doc.length && main.head === fence.to + 1) {
      const isEmptyLine = state.doc.lineAt(main.head).length === 0
      view.dispatch({
        changes: isEmptyLine ? { from: fence.to, to: main.head } : [],
        selection: { anchor: fence.codeTo },
        scrollIntoView: true,
        userEvent: 'delete.backward'
      })
      return true
    }
  }
  return false
}

export const deleteForwardInCodeBlock = (view: EditorView) => {
  const { main } = view.state.selection
  return main.empty && fencesOf(view.state).some((fence) => main.head === fence.codeTo || main.head === fence.from - 1)
}

const selectionInFence = (state: EditorState) =>
  state.selection.ranges.some((range) => fenceAround(fencesOf(state), range.head) !== undefined)

export const indentInCodeBlock = (view: EditorView) => {
  if (!selectionInFence(view.state)) return false
  if (!view.state.selection.main.empty) return indentMore(view)
  view.dispatch(view.state.replaceSelection(indentString(view.state, getIndentUnit(view.state))), {
    scrollIntoView: true,
    userEvent: 'input.indent'
  })
  return true
}

export const dedentInCodeBlock = (view: EditorView) => selectionInFence(view.state) && indentLess(view)

export const fenceLanguageAt = (state: EditorState, from: number) =>
  fencesOf(state).find((fence) => fence.from === from)?.lang ?? null

export const setFenceLanguage = (view: EditorView, from: number, token: string) => {
  const fence = fencesOf(view.state).find((candidate) => candidate.from === from)
  if (!fence || fence.lang === token) return
  view.dispatch({ changes: { from: fence.from + 3, to: fence.openTo, insert: token }, userEvent: 'input' })
}

export const promptExtensions: Extension = [
  markdown({ base: markdownLanguage, codeLanguages: findLanguage, addKeymap: false, completeHTMLTags: false }),
  syntaxHighlighting(composerHighlight),
  mentionHighlight,
  skillChips,
  fileChips,
  imageChips,
  codeBlocks,
  composerTheme
]

// Above the composer theme, whose two-line min-height would leave a blank line under a one-line bubble.
export const sentPromptTheme = Prec.highest(
  EditorView.theme({
    '&': { maxHeight: 'none' },
    '.cm-scroller': { overflow: 'visible' },
    '.cm-content': { minHeight: '0', caretColor: 'transparent' }
  })
)

type CommandCompletion = Completion & { description?: string }

export const renderCompletionDescription = (completion: CommandCompletion) => {
  if (!completion.description) return null
  const span = document.createElement('span')
  span.className = 'cm-completionDescription'
  span.textContent = completion.description
  return span
}

export const commandSource =
  (getCommands: () => Array<ComposerCommand>): CompletionSource =>
  (context: CompletionContext): CompletionResult | null => {
    const before = context.state.sliceDoc(0, context.pos)
    if (!/^\/[\w:.-]*$/.test(before)) return null
    const options = getCommands().map((command): CommandCompletion => {
      const name = command.name.replace(/^\//, '')
      return {
        label: `/${name}`,
        detail: command.argumentHint,
        description: command.description === undefined ? undefined : translate(command.description),
        apply: `/${name} `
      }
    })
    return options.length ? { from: 0, options, validFor: /^\/[\w:.-]*$/ } : null
  }

export const mentionSource =
  (getFiles: () => Promise<Array<string>>): CompletionSource =>
  async (context: CompletionContext): Promise<CompletionResult | null> => {
    const match = context.matchBefore(/(?:^|\s)@[^\s@]*$/)
    if (!match) return null
    const from = match.from + match.text.indexOf('@') + 1
    const files = await getFiles()
    if (!files.length) return null
    return {
      from,
      options: files.map((path) => ({ label: path, apply: `${path} ` })),
      validFor: /^[^\s@]*$/
    }
  }

export const isInsideCodeBlock = (state: EditorState) => {
  const pos = state.selection.main.head
  const start = syntaxTree(state).resolveInner(pos, -1)
  for (let node: typeof start | null = start; node; node = node.parent) {
    if (node.name !== 'FencedCode') continue
    const line = state.doc.lineAt(pos)
    const isClosingFence = node.to === line.to && line.from > node.from && /^\s*(```|~~~)/.test(line.text)
    return !isClosingFence
  }
  return false
}

export const replaceDoc = (view: EditorView, text: string, isRecall = false) => {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: text.length },
    annotations: isRecall ? recallAnnotation.of(true) : [],
    scrollIntoView: true
  })
}

export const insertAtCursor = (view: EditorView, text: string) => {
  const { from, to } = view.state.selection.main
  const before = view.state.sliceDoc(Math.max(0, from - 1), from)
  const insert = before && !/\s/.test(before) ? ` ${text}` : text
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
    userEvent: 'input'
  })
}

const readAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

export const readImageFiles = async (files: Array<File>) => {
  const accepted = files.filter((file) => file.type.startsWith('image/'))
  const rejected = files.filter((file) => !file.type.startsWith('image/')).map((file) => file.name || t`file`)
  const images = await Promise.all(
    accepted.map(async (file): Promise<ComposerImage> => {
      const dataBase64 = await readAsBase64(file)
      return {
        id: crypto.randomUUID(),
        name: file.name || t`pasted image`,
        mediaType: file.type,
        dataBase64,
        previewUrl: `data:${file.type};base64,${dataBase64}`
      }
    })
  )
  return { images, rejected }
}

export const attachedImage = (name: string, image: ImageInput): ComposerImage => ({
  id: crypto.randomUUID(),
  name,
  mediaType: image.mediaType,
  dataBase64: image.dataBase64,
  previewUrl: `data:${image.mediaType};base64,${image.dataBase64}`
})

const isInside = (path: string, root: string) =>
  path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`)

// Project-relative inside `root`, absolute elsewhere; quoted when the path has spaces, as Claude Code reads it.
export const attachmentMention = (attachment: ComposerAttachment, root: string | null) => {
  const relative =
    root && isInside(attachment.path, root) ? attachment.path.slice(root.length).replace(/^\//, '') || '.' : null
  const path = relative ?? attachment.path
  const shown = attachment.isDir && !path.endsWith('/') ? `${path}/` : path
  return /\s/.test(shown) ? `@"${shown}"` : `@${shown}`
}

// The folders an agent needs to read the attachments outside `root`: a folder itself, or a file's parent.
export const outsideDirs = (attachments: Array<ComposerAttachment>, root: string | null) =>
  attachments
    .filter((attachment) => !root || !isInside(attachment.path, root))
    .map((attachment) => (attachment.isDir ? attachment.path : attachment.path.replace(/\/[^/]*$/, '') || '/'))

const trimSlashes = (path: string) => path.replace(/\/+$/, '') || '/'

// Granting `/`, the home folder or a folder above it, or a hidden folder in home (`~/.ssh`, `~/.aws`) would hand the
// agent every key and token on the machine, so those stay mention-only. An unknown home grants nothing.
export const isGrantableDir = (dir: string, home: string | null) => {
  if (home === null || !dir.startsWith('/') || dir.split('/').some((part) => part === '..' || part === '.')) {
    return false
  }
  const path = trimSlashes(dir)
  const homePath = trimSlashes(home)
  if (path === '/' || isInside(homePath, path)) return false
  if (!isInside(path, homePath)) return true
  return !path.slice(homePath.length + 1).startsWith('.')
}

const toWhisperPcm = async (encoded: ArrayBuffer) => {
  if (encoded.byteLength === 0) return new Float32Array(0)
  const context = new AudioContext()
  try {
    const decoded = await context.decodeAudioData(encoded)
    const length = Math.ceil(decoded.duration * WHISPER_SAMPLE_RATE)
    if (length === 0) return new Float32Array(0)
    // A one-channel destination makes the renderer down-mix stereo input to mono.
    const offline = new OfflineAudioContext(1, length, WHISPER_SAMPLE_RATE)
    const source = offline.createBufferSource()
    source.buffer = decoded
    source.connect(offline.destination)
    source.start()
    const rendered = await offline.startRendering()
    return rendered.getChannelData(0)
  } finally {
    void context.close()
  }
}

type Recording = { recorder: MediaRecorder; stream: MediaStream; chunks: Array<Blob> }

const stopStream = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop()
}

export const useMicrophoneCapture = () => {
  const recording = useRef<Recording | null>(null)
  const [isRecording, setIsRecording] = useState(false)

  useEffect(
    () => () => {
      const current = recording.current
      if (!current) return
      recording.current = null
      if (current.recorder.state !== 'inactive') current.recorder.stop()
      stopStream(current.stream)
    },
    []
  )

  const start = useCallback(async () => {
    if (recording.current) return
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
    })
    const recorder = new MediaRecorder(stream)
    const chunks: Array<Blob> = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    recorder.start()
    recording.current = { recorder, stream, chunks }
    setIsRecording(true)
  }, [])

  const stop = useCallback(async () => {
    const current = recording.current
    if (!current) return new Float32Array(0)
    recording.current = null
    const stopped = new Promise<void>((resolve) => {
      current.recorder.addEventListener('stop', () => resolve(), { once: true })
    })
    current.recorder.stop()
    await stopped
    stopStream(current.stream)
    setIsRecording(false)
    const blob = new Blob(current.chunks, { type: current.recorder.mimeType })
    return toWhisperPcm(await blob.arrayBuffer())
  }, [])

  const cancel = useCallback(() => {
    const current = recording.current
    if (!current) return
    recording.current = null
    if (current.recorder.state !== 'inactive') current.recorder.stop()
    stopStream(current.stream)
    setIsRecording(false)
  }, [])

  return { isRecording, start, stop, cancel }
}

// Each mounted composer's actions, by its input element, so the shortcut registry can act on whichever is focused.
type ComposerActions = { submit: () => void; dictate: () => void }

const composers = new WeakMap<Element, ComposerActions>()

export const registerComposer = (input: Element, actions: ComposerActions) => {
  composers.set(input, actions)
  return () => {
    composers.delete(input)
  }
}

const composerAt = (target: Element | null) => {
  const input = target?.closest('[data-composer-input]') ?? document.querySelector('[data-composer-input]')
  return input ? composers.get(input) : undefined
}

export const submitComposerAt = (target: Element | null) => composerAt(target)?.submit()

export const dictateAt = (target: Element | null) => composerAt(target)?.dictate()
