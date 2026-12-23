import type { Completion, CompletionContext, CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { Annotation, Facet, Prec, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension, Range } from '@codemirror/state'
import { Decoration, EditorView, MatchDecorator, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { codeTokenStyles } from '@/features/editor/constants'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { ImageInput } from '@/lib/ipc'
import {
  codeBlocks,
  fenceLanguageChange,
  findLanguage,
  hiddenMarkers,
  inlineMarkdown,
  leaveBlockBelow,
  markdownSupport
} from './markdown'
import type { CodeBlock, InlineStyle } from './markdown'
import { appendText, imageToken, imageTokenRanges } from './prompt-text'
import type { ComposerAttachment, ComposerCommand, ComposerImage } from './types'

export const WHISPER_SAMPLE_RATE = 16_000

export const recallAnnotation = Annotation.define<boolean>()

const composerTheme = EditorView.theme({
  '&': { maxHeight: '40vh', backgroundColor: 'transparent', color: 'var(--foreground)', fontSize: '14px' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--font-sans)', lineHeight: '1.6' },
  '.cm-content': { minHeight: '1.6em', padding: '0', caretColor: 'var(--code-cursor)', userSelect: 'text' },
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
  '.cm-md-strong': { fontWeight: '600' },
  '.cm-md-em': { fontStyle: 'italic' },
  '.cm-md-code': {
    padding: '0 3px',
    borderRadius: '4px',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.88em',
    backgroundColor: 'var(--muted)'
  },
  '.cm-md-list-number': { color: 'var(--muted-foreground)' },
  '.cm-md-bullet': { display: 'inline-block', width: '0.6em', color: 'var(--muted-foreground)', textAlign: 'center' },
  '.cm-line.cm-code-line': {
    padding: '0 12px',
    fontFamily: 'var(--font-mono)',
    fontSize: '12.5px',
    backgroundColor: 'var(--muted)',
    borderLeft: '1px solid var(--border)',
    borderRight: '1px solid var(--border)',
    tabSize: '2'
  },
  '.cm-line.cm-code-open': {
    paddingTop: '4px',
    borderTop: '1px solid var(--border)',
    borderRadius: '8px 8px 0 0',
    color: 'var(--muted-foreground)'
  },
  '.cm-line.cm-code-close': {
    paddingBottom: '4px',
    borderBottom: '1px solid var(--border)',
    borderRadius: '0 0 8px 8px',
    color: 'var(--muted-foreground)'
  },
  '.cm-line.cm-code-collapsed': { height: '8px', paddingBottom: '0', fontSize: '0', lineHeight: '0' },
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
    lineHeight: '20px',
    verticalAlign: 'middle',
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

const codeHighlight = HighlightStyle.define(codeTokenStyles)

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
      if (!names.has(name) || dismissed.includes(start)) continue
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
      if (!attachment) continue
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
  pickLanguage?: (from: number, anchor: HTMLElement) => void
}

const NO_ACTIONS: ComposerViewActions = { openImage: () => {} }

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

class CodeHeaderWidget extends WidgetType {
  constructor(
    readonly from: number,
    readonly lang: string,
    readonly isInteractive: boolean
  ) {
    super()
  }

  eq(other: CodeHeaderWidget) {
    return other.from === this.from && other.lang === this.lang && other.isInteractive === this.isInteractive
  }

  toDOM(view: EditorView) {
    const label = languageLabel(this.lang)
    if (!this.isInteractive) {
      const pill = document.createElement('span')
      pill.className = 'cm-code-lang'
      pill.textContent = label
      return pill
    }
    const pill = document.createElement('button')
    pill.type = 'button'
    pill.className = 'cm-code-lang'
    pill.setAttribute('aria-label', t`Code language: ${label}`)
    pill.append(label, lucideIcon(CHEVRON_PATHS))
    pill.addEventListener('mousedown', (event) => event.preventDefault())
    pill.addEventListener('click', () => view.state.facet(composerActions).pickLanguage?.(this.from, pill))
    return pill
  }

  ignoreEvent() {
    return true
  }
}

class EmptyWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    return document.createElement('span')
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    const bullet = document.createElement('span')
    bullet.className = 'cm-md-bullet'
    bullet.textContent = '•'
    return bullet
  }
}

const CODE_LINE = Decoration.line({ class: 'cm-code-line' })
const CODE_OPEN = Decoration.line({ class: 'cm-code-line cm-code-open' })
const CODE_CLOSE = Decoration.line({ class: 'cm-code-line cm-code-close' })
const CODE_CLOSE_HIDDEN = Decoration.line({ class: 'cm-code-line cm-code-close cm-code-collapsed' })
const HIDE_CLOSE = Decoration.replace({ widget: new EmptyWidget() })
const HIDE_MARK = Decoration.replace({})
const BULLET = Decoration.replace({ widget: new BulletWidget() })
const LIST_NUMBER = Decoration.mark({ class: 'cm-md-list-number' })
const INLINE: Record<InlineStyle, Decoration> = {
  code: Decoration.mark({ class: 'cm-md-code' }),
  strong: Decoration.mark({ class: 'cm-md-strong' }),
  em: Decoration.mark({ class: 'cm-md-em' })
}

// Markdown that overlaps a chip stays plain, so a hidden marker never cuts into a chip's replaced range.
const overlapsChip = (view: EditorView, from: number, to: number) =>
  view.state.facet(EditorView.atomicRanges).some((source) => {
    let hit = false
    source(view).between(from, to, (start, end) => {
      if (start >= to || end <= from) return
      hit = true
      return false
    })
    return hit
  })

const blockDecorations = (view: EditorView, block: CodeBlock, hiddenSides: ReadonlySet<'open' | 'close'>) => {
  const { state } = view
  const ranges: Array<Range<Decoration>> = [CODE_OPEN.range(block.from)]
  for (let pos = block.codeFrom; pos <= block.codeTo;) {
    const line = state.doc.lineAt(pos)
    ranges.push(CODE_LINE.range(line.from))
    pos = line.to + 1
  }
  ranges.push((hiddenSides.has('close') ? CODE_CLOSE_HIDDEN : CODE_CLOSE).range(block.closeFrom))
  if (hiddenSides.has('open')) {
    const header = new CodeHeaderWidget(block.from, block.lang, !state.readOnly)
    ranges.push(Decoration.replace({ widget: header }).range(block.from, block.openTo))
  }
  if (hiddenSides.has('close')) ranges.push(HIDE_CLOSE.range(block.closeFrom, block.to))
  return ranges
}

const markdownDecorations = (view: EditorView) => {
  const { state } = view
  const blocks = codeBlocks(state)
  const { spans, lists } = inlineMarkdown(state)
  const shown = spans.filter((span) => !overlapsChip(view, span.from, span.to))
  const { fences, marks } = hiddenMarkers(state, blocks, shown)
  const ranges: Array<Range<Decoration>> = []
  for (const block of blocks) {
    const hiddenSides = new Set(fences.filter((fence) => fence.block === block).map((fence) => fence.side))
    ranges.push(...blockDecorations(view, block, hiddenSides))
  }
  for (const span of shown) ranges.push(INLINE[span.style].range(span.from, span.to))
  for (const mark of marks) if (mark.to > mark.from) ranges.push(HIDE_MARK.range(mark.from, mark.to))
  for (const list of lists) {
    if (overlapsChip(view, list.from, list.to)) continue
    ranges.push((list.kind === 'bullet' ? BULLET : LIST_NUMBER).range(list.from, list.to))
  }
  return Decoration.set(ranges, true)
}

const markdownView = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = markdownDecorations(view)
    }

    update(update: ViewUpdate) {
      if (update.transactions.length > 0 || update.viewportChanged) this.decorations = markdownDecorations(update.view)
    }
  },
  { decorations: (plugin) => plugin.decorations }
)

// A wrapped last line moves down within itself first; only its last row leaves the block.
export const leaveCodeBlockDown = (view: EditorView) => {
  const { main } = view.state.selection
  if (!main.empty || view.moveVertically(main, true).head <= view.state.doc.lineAt(main.head).to) return false
  return leaveBlockBelow(view)
}

export const setFenceLanguage = (view: EditorView, from: number, token: string) => {
  const changes = fenceLanguageChange(view.state, from, token)
  if (changes) view.dispatch({ changes, userEvent: 'input' })
}

export const fenceLanguageAt = (view: EditorView, from: number) =>
  codeBlocks(view.state).find((block) => block.from === from)?.lang ?? null

export const promptExtensions: Extension = [
  markdownSupport,
  syntaxHighlighting(codeHighlight),
  mentionHighlight,
  skillChips,
  fileChips,
  imageChips,
  markdownView,
  composerTheme
]

// Above the composer theme, so a sent prompt gets the ledger's prompt size and no scroll box.
export const sentPromptTheme = Prec.highest(
  EditorView.theme({
    '&': { maxHeight: 'none', fontSize: '15px', fontWeight: '500' },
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

const insertCommand =
  (load: () => Promise<string>) => (view: EditorView, _completion: Completion, from: number, to: number) => {
    view.dispatch({ changes: { from, to, insert: '' }, userEvent: 'delete' })
    load()
      .then((text) => insertAtCursor(view, text))
      .catch((error: unknown) => toast.error(t`Could not read the prompt`, { description: String(error) }))
  }

export const commandSource =
  (getCommands: () => Array<ComposerCommand>): CompletionSource =>
  (context: CompletionContext): CompletionResult | null => {
    const match = context.matchBefore(/(?:^|\s)\/[\w:.-]*$/)
    if (!match) return null
    const commands = getCommands().map((command): CommandCompletion => {
      const name = command.name.replace(/^\//, '')
      return {
        label: `/${name}`,
        detail: command.argumentHint,
        description: command.description === undefined ? undefined : translate(command.description),
        apply: command.insert ? insertCommand(command.insert) : `/${name} `
      }
    })
    const from = match.from + match.text.indexOf('/')
    return commands.length ? { from, options: commands, validFor: /^\/[\w:.-]*$/ } : null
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

// In memory only: a draft outlives switching threads or pages, not a restart.
export const composerDrafts = new Map<string, string>()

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

const shownDrafts = new Map<string, EditorView>()

export const showDraft = (key: string, view: EditorView) => {
  shownDrafts.set(key, view)
  return () => {
    if (shownDrafts.get(key) === view) shownDrafts.delete(key)
  }
}

// A composer that shows this draft again would overwrite a change made only to the map.
export const addToDraft = (key: string, text: string) => {
  const view = shownDrafts.get(key)
  if (view) insertAtCursor(view, text)
  else composerDrafts.set(key, appendText(composerDrafts.get(key) ?? '', text))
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

type Recording = {
  recorder: MediaRecorder
  stream: MediaStream
  chunks: Array<Blob>
  stopped: Promise<void>
  stopWatching: () => void
}

const openMicrophoneSettings = () => {
  ipc
    .permissionOpenSettings('microphone')
    .catch((error: unknown) => toast.error(t`Could not open the system settings`, { description: String(error) }))
}

const stopStream = (stream: MediaStream) => {
  for (const track of stream.getTracks()) track.stop()
}

const LEVEL_INTERVAL_MS = 100
// Speech RMS sits around 0.05 to 0.3; the gain spreads it over a 0 to 1 meter.
const LEVEL_GAIN = 4
const SILENCE_LEVEL = 0.04
// Without a timeslice WebKit throws the whole recording away when the microphone is unplugged.
const CHUNK_MS = 500
// The backend refuses recordings over 10 minutes, so this stops just before and keeps what was said.
const MAX_RECORDING_MS = 10 * 60 * 1000 - 5000

// `fellBack` is true when the chosen input is gone and the system default records instead.
export const openMicrophone = async (deviceId: string) => {
  const audio = { channelCount: 1, echoCancellation: true, noiseSuppression: true }
  if (deviceId !== '') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: deviceId } } })
      return { stream, fellBack: false }
    } catch (error) {
      const isMissing =
        error instanceof DOMException && (error.name === 'OverconstrainedError' || error.name === 'NotFoundError')
      if (!isMissing) throw error
    }
  }
  return { stream: await navigator.mediaDevices.getUserMedia({ audio }), fellBack: deviceId !== '' }
}

export const showMicrophoneError = (error: unknown) => {
  const name = error instanceof DOMException ? error.name : null
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    toast.error(t`Mood Code is not allowed to use the microphone`, {
      description: t`Allow it in the system settings, then try again.`,
      action: { label: t`Open settings`, onClick: openMicrophoneSettings }
    })
    return
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    toast.error(t`No microphone is connected`, { description: t`Connect one, then try again.` })
    return
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    toast.error(t`Could not open the microphone`, {
      description: t`Another app may be using it. Close that app or pick another microphone in Settings → Voice.`
    })
    return
  }
  const reason = error instanceof Error ? error.message : String(error)
  toast.error(t`Dictation failed: ${reason}`)
}

export const watchLevel = (stream: MediaStream, onLevel: (level: number) => void) => {
  const context = new AudioContext()
  const source = context.createMediaStreamSource(stream)
  const analyser = context.createAnalyser()
  analyser.fftSize = 2048
  source.connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  const timer = window.setInterval(() => {
    // A suspended context reads as silence, which would stop a recording in the middle of a sentence.
    if (context.state !== 'running') {
      void context.resume()
      return
    }
    analyser.getFloatTimeDomainData(samples)
    let sum = 0
    for (const sample of samples) sum += sample * sample
    onLevel(Math.min(1, Math.sqrt(sum / samples.length) * LEVEL_GAIN))
  }, LEVEL_INTERVAL_MS)
  return () => {
    window.clearInterval(timer)
    source.disconnect()
    void context.close()
  }
}

type CaptureOptions = { deviceId: string; silenceMs: number | null; onEnd: () => void }

export const useMicrophoneCapture = () => {
  const recording = useRef<Recording | null>(null)
  const isOpening = useRef(false)
  const isMounted = useRef(true)

  const release = useCallback(() => {
    const current = recording.current
    if (!current) return
    recording.current = null
    if (current.recorder.state !== 'inactive') current.recorder.stop()
    current.stopWatching()
    stopStream(current.stream)
  }, [])

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
      release()
    }
  }, [release])

  const start = useCallback(async ({ deviceId, silenceMs, onEnd }: CaptureOptions) => {
    if (recording.current || isOpening.current) return { isStarted: false, fellBack: false }
    isOpening.current = true
    const { stream, fellBack } = await openMicrophone(deviceId).finally(() => {
      isOpening.current = false
    })
    // The permission prompt can outlive the composer, and nothing would turn this stream off again.
    if (!isMounted.current) {
      stopStream(stream)
      return { isStarted: false, fellBack: false }
    }
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream)
      recorder.start(CHUNK_MS)
    } catch (error) {
      stopStream(stream)
      throw error
    }
    const chunks: Array<Blob> = []
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }
    let isEnded = false
    const end = () => {
      if (isEnded || recording.current?.recorder !== recorder) return
      isEnded = true
      onEnd()
    }
    // Unplugging the microphone stops the recorder by itself, so waiting for `stop` later would never finish.
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        resolve()
        end()
      }
    })
    let lastSound = Date.now()
    const stopLevel =
      silenceMs === null
        ? () => {}
        : watchLevel(stream, (level) => {
            const now = Date.now()
            if (level >= SILENCE_LEVEL) lastSound = now
            else if (now - lastSound >= silenceMs) end()
          })
    const limit = window.setTimeout(end, MAX_RECORDING_MS)
    const stopWatching = () => {
      window.clearTimeout(limit)
      stopLevel()
    }
    recording.current = { recorder, stream, chunks, stopped, stopWatching }
    return { isStarted: true, fellBack }
  }, [])

  const stop = useCallback(async () => {
    const current = recording.current
    if (!current) return new Float32Array(0)
    release()
    await current.stopped
    const blob = new Blob(current.chunks, { type: current.recorder.mimeType })
    return toWhisperPcm(await blob.arrayBuffer())
  }, [release])

  return { start, stop }
}

// Each mounted composer's actions, by its input element, so the shortcut registry can act on whichever is focused.
type ComposerActions = { submit: () => void; dictate: () => void; insert: (text: string) => void }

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

// A plugin or a command puts text in the focused split's message box, else in the first one.
export const insertIntoComposer = (text: string) => {
  const composer = composerAt(document.querySelector('[data-focused] [data-composer-input]'))
  composer?.insert(text)
  return composer !== undefined
}
