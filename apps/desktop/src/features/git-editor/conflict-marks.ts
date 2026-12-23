import { RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { keptLines, nextConflict, parseConflicts } from './conflicts'
import type { Conflict, Keep } from './conflicts'
import { fitToView } from './fit'
import { useGitEditor } from './store'

const PARSE_MS = 150

const conflictsIn = (view: EditorView) => parseConflicts(view.state.doc.iterLines())

const conflictAt = (view: EditorView, pos: number) => {
  const line = view.state.doc.lineAt(pos).number - 1
  return conflictsIn(view).find(({ start, end }) => start <= line && line <= end) ?? null
}

const solve = (view: EditorView, conflict: Conflict, keep: Keep) => {
  if (view.state.readOnly) {
    toast.info(t`This file is open for reading only.`)
    return
  }
  const { doc } = view.state
  const kept = keptLines(doc.toJSON(), conflict, keep)
  const [from, last] = [doc.line(conflict.start + 1).from, doc.line(conflict.end + 1)]
  const hasMore = last.number < doc.lines
  // Without lines left their break goes too: the one after them, or at the end of the file the one before.
  const change =
    kept.length > 0
      ? { from, to: last.to, insert: kept.join('\n') }
      : { from: hasMore ? from : Math.max(from - 1, 0), to: hasMore ? last.to + 1 : last.to, insert: '' }
  view.dispatch({ changes: change, selection: { anchor: change.from }, userEvent: 'input', scrollIntoView: true })
}

export const solveAtCursor = (view: EditorView, keep: Keep) => {
  const conflict = conflictAt(view, view.state.selection.main.head)
  if (conflict) solve(view, conflict, keep)
  else toast.info(t`Put the cursor in a conflict first.`)
}

// False when there is none further on in this file.
export const goToConflict = (view: EditorView, step: 1 | -1, from?: number) => {
  const line = from ?? view.state.doc.lineAt(view.state.selection.main.head).number - 1
  const next = nextConflict(conflictsIn(view), line, step)
  if (!next) return false
  const anchor = view.state.doc.line(next.start + 1).from
  view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'start', yMargin: 80 }) })
  view.focus()
  return true
}

const releases = new WeakMap<HTMLElement, () => void>()

class ConflictButtons extends WidgetType {
  constructor(
    readonly number: number,
    readonly count: number,
    readonly ours: string,
    readonly theirs: string
  ) {
    super()
  }

  eq(other: ConflictButtons) {
    const isSame = other.number === this.number && other.count === this.count
    return isSame && other.ours === this.ours && other.theirs === this.theirs
  }

  ignoreEvent() {
    return true
  }

  toDOM(view: EditorView) {
    const { number, count, ours, theirs } = this
    const dom = document.createElement('div')
    dom.className = 'cm-conflictButtons'
    dom.setAttribute('role', 'group')
    dom.setAttribute('aria-label', t`Conflict ${number} of ${count}`)
    const text = document.createElement('span')
    text.textContent = t`Conflict ${number} of ${count}`
    dom.append(text)
    const choices: Array<[Keep, string, string]> = [
      ['ours', t`Keep ours`, ours === '' ? t`Keep the first lines` : t`Keep the lines from ${ours}`],
      ['theirs', t`Keep theirs`, theirs === '' ? t`Keep the second lines` : t`Keep the lines from ${theirs}`],
      ['both', t`Keep both`, t`Keep the first lines, then the second`]
    ]
    for (const [keep, label, title] of choices) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'cm-chunk-choice'
      button.textContent = label
      button.title = title
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('click', () => {
        const conflict = conflictAt(view, view.posAtDOM(dom))
        if (conflict) solve(view, conflict, keep)
        view.focus()
      })
      dom.append(button)
    }
    releases.set(dom, fitToView(view, dom))
    return dom
  }

  destroy(dom: HTMLElement) {
    releases.get(dom)?.()
    releases.delete(dom)
  }
}

const lineOf = (part: string) => Decoration.line({ class: `cm-conflict-${part}` })

const LINES = { ours: lineOf('ours'), base: lineOf('base'), theirs: lineOf('theirs'), middle: lineOf('middle') }

const decorationsOf = (view: EditorView, conflicts: ReadonlyArray<Conflict>): DecorationSet => {
  const { doc } = view.state
  const builder = new RangeSetBuilder<Decoration>()
  conflicts.forEach(({ start, base, middle, end, ours, theirs }, index) => {
    const first = doc.line(start + 1).from
    const widget = new ConflictButtons(index + 1, conflicts.length, ours, theirs)
    builder.add(first, first, Decoration.widget({ widget, block: true, side: -1 }))
    for (let line = start; line <= end; line++) {
      const { from } = doc.line(line + 1)
      const part = line < (base ?? middle) ? 'ours' : line < middle ? 'base' : line === middle ? 'middle' : 'theirs'
      builder.add(from, from, LINES[part])
    }
  })
  return builder.finish()
}

const setMarks = StateEffect.define<DecorationSet>()

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(setMarks)) return effect.value
    return transaction.docChanged ? value.map(transaction.changes) : value
  },
  provide: (field) => EditorView.decorations.from(field)
})

const note = (path: string, count: number) => {
  if (useGitEditor.getState().onScreen[path] === count) return
  useGitEditor.setState(({ onScreen }) => ({ onScreen: { ...onScreen, [path]: count } }))
}

const createPlugin = (view: EditorView, path: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let count = 0

  const parse = () => {
    const conflicts = conflictsIn(view)
    note(path, conflicts.length)
    if (conflicts.length === 0 && count === 0) return
    count = conflicts.length
    view.dispatch({ effects: setMarks.of(decorationsOf(view, conflicts)) })
  }

  const parseSoon = (delay: number) => {
    clearTimeout(timer)
    timer = setTimeout(parse, delay)
  }

  parseSoon(0)

  return {
    update(update: ViewUpdate) {
      if (update.docChanged) parseSoon(PARSE_MS)
    },
    destroy: () => clearTimeout(timer)
  }
}

const tint = (token: string, percent: number) => `color-mix(in srgb, var(${token}) ${percent}%, transparent)`

const theme = EditorView.theme({
  '.cm-conflict-ours': { backgroundColor: tint('--git-added', 14) },
  '.cm-conflict-base, .cm-conflict-middle': { backgroundColor: tint('--muted-foreground', 12) },
  '.cm-conflict-theirs': { backgroundColor: tint('--code-info', 16) },
  '.cm-conflictButtons': {
    position: 'sticky',
    boxSizing: 'border-box',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: '4px',
    padding: '3px 6px',
    borderTop: '1px solid var(--border)',
    color: 'var(--muted-foreground)',
    fontFamily: 'var(--font-sans)',
    fontSize: '11px'
  },
  '.cm-conflictButtons > span': { marginRight: '4px' },
  '.cm-conflictButtons button': {
    padding: '0 6px',
    borderRadius: '3px',
    border: '1px solid var(--border)',
    background: 'var(--background)',
    color: 'var(--foreground)',
    lineHeight: '18px'
  },
  '.cm-conflictButtons button:hover': { background: 'var(--accent)' }
})

export const conflictMarks = (path: string): Extension => [
  marksField,
  ViewPlugin.define((view) => createPlugin(view, path)),
  theme
]
