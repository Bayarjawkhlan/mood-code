import { StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension, Range } from '@codemirror/state'
import { BlockType, Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, gutter } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { newId } from '@/features/workspace/store'
import { i18n } from '@/lib/i18n'
import { LucideProvider } from 'lucide-react'
import { NoteCard, NoteEditor } from './components/note-card'
import { quoteAt, splitLines } from './notes'
import { useReviewNotes } from './store'
import type { LineRange, NoteScope, ReviewNote } from './types'

// `noteId` is null for a new note. Drafts outlive the view, so a diff that rebuilds (a reload, a layout switch)
// keeps the note being written.
type Draft = LineRange & { noteId: string | null; text: string }

type Drag = { anchor: number; head: number }

const REANCHOR_DELAY_MS = 300

const drafts = new Map<string, Draft>()

const scopeId = ({ key, path, side }: NoteScope) => `${key}\u0000${path}\u0000${side}`

const notesOf = (scope: NoteScope) =>
  (useReviewNotes.getState().reviews[scope.key] ?? []).filter(
    (note) => note.path === scope.path && note.side === scope.side
  )

const sameNotes = (a: ReadonlyArray<ReviewNote>, b: ReadonlyArray<ReviewNote>) =>
  a.length === b.length && a.every((note, index) => note === b[index])

const setNotes = StateEffect.define<Array<ReviewNote>>()
const setDraft = StateEffect.define<Draft | null>()
const setHover = StateEffect.define<number | null>()
const setDrag = StateEffect.define<Drag | null>()

type ReviewState = { notes: Array<ReviewNote>; draft: Draft | null; hover: number | null; drag: Drag | null }

const renderInto = (dom: HTMLElement, node: ReactNode, onDrawn: () => void) => {
  const root = createRoot(dom)
  // An editor made in a React effect draws its notes there too, where React cannot be flushed. A microtask later it
  // can, and that is still before the next paint.
  queueMicrotask(() => {
    flushSync(() =>
      root.render(
        <I18nProvider i18n={i18n}>
          <TooltipProvider>
            <LucideProvider strokeWidth={1.5}>{node}</LucideProvider>
          </TooltipProvider>
        </I18nProvider>
      )
    )
    onDrawn()
  })
  // React may not unmount a root during CodeMirror's update, which is where widgets are destroyed.
  return () => queueMicrotask(() => root.unmount())
}

const unmounts = new WeakMap<HTMLElement, () => void>()

abstract class ReactBlock extends WidgetType {
  abstract render(view: EditorView): ReactNode

  toDOM(view: EditorView) {
    const dom = document.createElement('div')
    dom.className = 'cm-review-note'
    dom.contentEditable = 'false'
    unmounts.set(
      dom,
      renderInto(dom, this.render(view), () => view.requestMeasure())
    )
    return dom
  }

  destroy(dom: HTMLElement) {
    unmounts.get(dom)?.()
  }

  ignoreEvent() {
    return true
  }
}

class NoteWidget extends ReactBlock {
  constructor(
    readonly scope: NoteScope,
    readonly note: ReviewNote
  ) {
    super()
  }

  eq(other: NoteWidget) {
    return other.note === this.note
  }

  render(view: EditorView) {
    const { note, scope } = this
    const handleEdit = () => {
      const draft = { from: note.from, to: note.to, noteId: note.id, text: note.text }
      drafts.set(scopeId(scope), draft)
      view.dispatch({ effects: setDraft.of(draft) })
    }
    return (
      <NoteCard note={note} onEdit={handleEdit} onDelete={() => useReviewNotes.getState().remove(scope.key, note.id)} />
    )
  }
}

class DraftWidget extends ReactBlock {
  constructor(
    readonly scope: NoteScope,
    readonly draft: Draft
  ) {
    super()
  }

  eq(other: DraftWidget) {
    return (
      other.draft.from === this.draft.from &&
      other.draft.to === this.draft.to &&
      other.draft.noteId === this.draft.noteId
    )
  }

  render(view: EditorView) {
    const { scope, draft } = this
    const id = scopeId(scope)
    const close = () => {
      drafts.delete(id)
      view.dispatch({ effects: setDraft.of(null) })
      view.focus()
    }
    const handleSave = (text: string) => {
      const store = useReviewNotes.getState()
      if (draft.noteId !== null) {
        store.edit(scope.key, draft.noteId, text)
      } else {
        const lines = splitLines(view.state.doc.toString())
        store.add(scope.key, {
          id: newId(),
          path: scope.path,
          side: scope.side,
          from: draft.from,
          to: draft.to,
          quote: quoteAt(lines, draft),
          text,
          outdated: false,
          createdAt: Date.now()
        })
      }
      close()
    }
    return (
      <NoteEditor
        range={draft}
        initialText={draft.text}
        isNew={draft.noteId === null}
        onChange={(text) => {
          const current = drafts.get(id)
          if (current) drafts.set(id, { ...current, text })
        }}
        onSave={handleSave}
        onCancel={close}
      />
    )
  }
}

const rangeOf = (drag: Drag): LineRange => ({
  from: Math.min(drag.anchor, drag.head),
  to: Math.max(drag.anchor, drag.head)
})

const rangeLine = Decoration.line({ class: 'cm-review-range' })

const lineEnd = (state: EditorState, line: number) => state.doc.line(Math.min(Math.max(line, 1), state.doc.lines)).to

const decorationsOf = (state: EditorState, scope: NoteScope, review: ReviewState): DecorationSet => {
  const ranges: Array<Range<Decoration>> = []
  const marked = review.drag ? rangeOf(review.drag) : review.draft
  if (marked) {
    for (let line = marked.from; line <= Math.min(marked.to, state.doc.lines); line += 1) {
      ranges.push(rangeLine.range(state.doc.line(line).from))
    }
  }
  for (const note of review.notes) {
    if (note.id === review.draft?.noteId) continue
    ranges.push(
      Decoration.widget({ widget: new NoteWidget(scope, note), block: true, side: 1 }).range(lineEnd(state, note.to))
    )
  }
  if (review.draft) {
    ranges.push(
      Decoration.widget({ widget: new DraftWidget(scope, review.draft), block: true, side: 2 }).range(
        lineEnd(state, review.draft.to)
      )
    )
  }
  return Decoration.set(ranges, true)
}

class PlusMarker extends GutterMarker {
  constructor(readonly isActive: boolean) {
    super()
  }

  eq(other: PlusMarker) {
    return other.isActive === this.isActive
  }

  toDOM() {
    const dom = document.createElement('span')
    dom.className = this.isActive ? 'cm-review-plus cm-review-plus-active' : 'cm-review-plus'
    dom.textContent = '+'
    return dom
  }
}

const PLUS = new PlusMarker(false)
const PLUS_ACTIVE = new PlusMarker(true)

const textLineAt = (view: EditorView, clientY: number) => {
  const block = view.elementAtHeight(clientY - view.documentTop)
  if (block.type !== BlockType.Text) return null
  return view.state.doc.lineAt(block.from).number
}

export const reviewNotesExtension = (scope: NoteScope): Extension => {
  const reviewField = StateField.define<ReviewState>({
    create: () => ({ notes: notesOf(scope), draft: drafts.get(scopeId(scope)) ?? null, hover: null, drag: null }),
    update: (value, transaction) => {
      let next = value
      for (const effect of transaction.effects) {
        if (effect.is(setNotes)) next = { ...next, notes: effect.value }
        else if (effect.is(setDraft)) next = { ...next, draft: effect.value }
        else if (effect.is(setHover)) next = { ...next, hover: effect.value }
        else if (effect.is(setDrag)) next = { ...next, drag: effect.value }
      }
      return next
    }
  })

  const decorations = StateField.define<DecorationSet>({
    create: (state) => decorationsOf(state, scope, state.field(reviewField)),
    update: (value, transaction) => {
      const next = transaction.state.field(reviewField)
      const previous = transaction.startState.field(reviewField)
      const isSame = next.notes === previous.notes && next.draft === previous.draft && next.drag === previous.drag
      return transaction.docChanged || !isSame ? decorationsOf(transaction.state, scope, next) : value
    },
    provide: (field) => EditorView.decorations.from(field)
  })

  const startDrag = (view: EditorView, line: number) => {
    let drag: Drag = { anchor: line, head: line }
    view.dispatch({ effects: setDrag.of(drag) })
    const handleMove = (event: MouseEvent) => {
      const head = textLineAt(view, event.clientY)
      if (head === null || head === drag.head) return
      drag = { ...drag, head }
      view.dispatch({ effects: setDrag.of(drag) })
    }
    const handleUp = () => {
      window.removeEventListener('mousemove', handleMove)
      window.removeEventListener('mouseup', handleUp)
      const draft: Draft = { ...rangeOf(drag), noteId: null, text: '' }
      drafts.set(scopeId(scope), draft)
      view.dispatch({ effects: [setDrag.of(null), setDraft.of(draft)] })
    }
    window.addEventListener('mousemove', handleMove)
    window.addEventListener('mouseup', handleUp)
  }

  const plusGutter = gutter({
    class: 'cm-review-gutter',
    lineMarker: (view, block) => {
      const { hover, drag } = view.state.field(reviewField)
      const line = view.state.doc.lineAt(block.from).number
      if (drag) {
        const range = rangeOf(drag)
        return line >= range.from && line <= range.to ? PLUS_ACTIVE : null
      }
      return line === hover ? PLUS : null
    },
    lineMarkerChange: (update) => update.state.field(reviewField) !== update.startState.field(reviewField),
    initialSpacer: () => PLUS,
    domEventHandlers: {
      mousedown: (view, block, event) => {
        if (!(event instanceof MouseEvent) || event.button !== 0) return false
        event.preventDefault()
        startDrag(view, view.state.doc.lineAt(block.from).number)
        return true
      }
    }
  })

  const sync = ViewPlugin.fromClass(
    class {
      notes: Array<ReviewNote>
      timer: ReturnType<typeof setTimeout> | undefined
      unsubscribe: () => void
      handleMove: (event: MouseEvent) => void
      handleLeave: () => void

      constructor(readonly view: EditorView) {
        this.notes = view.state.field(reviewField).notes
        this.unsubscribe = useReviewNotes.subscribe(() => this.pull())
        this.handleMove = (event) => {
          const line = textLineAt(view, event.clientY)
          if (line !== view.state.field(reviewField).hover) view.dispatch({ effects: setHover.of(line) })
        }
        this.handleLeave = () => {
          if (view.state.field(reviewField).hover !== null) view.dispatch({ effects: setHover.of(null) })
        }
        view.dom.addEventListener('mousemove', this.handleMove)
        view.dom.addEventListener('mouseleave', this.handleLeave)
        // The view cannot take a transaction while it is being built.
        queueMicrotask(() => this.reanchor())
      }

      pull() {
        const notes = notesOf(scope)
        if (sameNotes(notes, this.notes)) return
        this.notes = notes
        this.view.dispatch({ effects: setNotes.of(notes) })
      }

      reanchor() {
        useReviewNotes
          .getState()
          .reanchor(scope.key, scope.path, scope.side, splitLines(this.view.state.doc.toString()))
      }

      update(update: ViewUpdate) {
        if (!update.docChanged) return
        clearTimeout(this.timer)
        this.timer = setTimeout(() => this.reanchor(), REANCHOR_DELAY_MS)
      }

      destroy() {
        clearTimeout(this.timer)
        this.unsubscribe()
        this.view.dom.removeEventListener('mousemove', this.handleMove)
        this.view.dom.removeEventListener('mouseleave', this.handleLeave)
      }
    }
  )

  return [reviewField, decorations, plusGutter, sync, reviewTheme]
}

const reviewTheme = EditorView.baseTheme({
  '.cm-review-gutter .cm-gutterElement': { cursor: 'pointer', padding: '0 2px' },
  '.cm-review-plus': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '14px',
    height: '14px',
    marginTop: '2px',
    borderRadius: '4px',
    background: 'var(--primary)',
    color: 'var(--primary-foreground)',
    fontFamily: 'var(--font-sans)',
    fontSize: '12px',
    fontWeight: '600',
    lineHeight: '1'
  },
  '.cm-review-range': { backgroundColor: 'color-mix(in srgb, var(--primary) 14%, transparent)' },
  '.cm-review-note': { padding: '4px 8px', fontFamily: 'var(--font-sans)', whiteSpace: 'normal' }
})
