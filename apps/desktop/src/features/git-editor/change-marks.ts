import { Facet, RangeSet, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { EditorView, GutterMarker, ViewPlugin, gutter } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { useSettings } from '@/features/settings/store'
import { baseOf, watchBase } from './base'
import { changesOf } from './changes'
import type { Changes } from './changes'
import { useGitEditor } from './store'

const COMPARE_MS = 150

// What a view shows, for the commands. `old` is the committed side of a split diff.
type GitView = { path: string; docId: string; side: 'shown' | 'old' }

export const gitView = Facet.define<GitView, GitView | null>({ combine: (views) => views[0] ?? null })

type Kind = 'added' | 'changed' | 'removedAbove' | 'removedBelow'

class ChangeMark extends GutterMarker {
  constructor(
    readonly kind: Kind,
    readonly isStaged: boolean
  ) {
    super()
  }

  eq(other: ChangeMark) {
    return other.kind === this.kind && other.isStaged === this.isStaged
  }

  toDOM() {
    const dom = document.createElement('div')
    dom.className = `cm-changeMark cm-changeMark-${this.kind}${this.isStaged ? ' cm-changeMark-staged' : ''}`
    return dom
  }
}

const marks = new Map(
  (['added', 'changed', 'removedAbove', 'removedBelow'] as const).flatMap((kind) =>
    [true, false].map((isStaged) => [`${kind} ${isStaged}`, new ChangeMark(kind, isStaged)] as const)
  )
)

const markOf = (kind: Kind, isStaged: boolean) => marks.get(`${kind} ${isStaged}`) ?? new ChangeMark(kind, isStaged)

const marksOf = ({ base, doc, hunks, staged }: Changes): RangeSet<GutterMarker> => {
  // Every line of a file that is not committed yet is new, which says nothing.
  if (base.head === null) return RangeSet.empty
  const builder = new RangeSetBuilder<GutterMarker>()
  const starts: Array<[number, GutterMarker]> = []
  hunks.forEach(({ fromA, toA, fromB, toB }, index) => {
    const isStaged = staged[index] === true
    if (fromB === toB) {
      const isLast = fromB >= doc.lines
      starts.push([
        doc.line(isLast ? doc.lines : fromB + 1).from,
        markOf(isLast ? 'removedBelow' : 'removedAbove', isStaged)
      ])
      return
    }
    const mark = markOf(fromA === toA ? 'added' : 'changed', isStaged)
    for (let line = fromB; line < toB; line++) starts.push([doc.line(line + 1).from, mark])
  })
  for (const [at, mark] of starts) builder.add(at, at, mark)
  return builder.finish()
}

export const setChanges = StateEffect.define<Changes | null>()

type Shown = { changes: Changes | null; marks: RangeSet<GutterMarker> }

const NOTHING: Shown = { changes: null, marks: RangeSet.empty }

export const changesField = StateField.define<Shown>({
  create: () => NOTHING,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setChanges)) return effect.value ? { changes: effect.value, marks: marksOf(effect.value) } : NOTHING
    }
    return transaction.docChanged ? { changes: value.changes, marks: value.marks.map(transaction.changes) } : value
  }
})

// As the text and the commit are now. The marks may be a moment behind, so nothing may act on their lines.
export const currentChanges = (state: EditorState, path: string): Changes | null => {
  const base = baseOf(path)
  if (base?.type !== 'known') return null
  const known = state.field(changesField, false)?.changes
  return known?.base === base && known.doc === state.doc ? known : changesOf(base, state.doc)
}

export type ChangesListener = (view: EditorView, changes: Changes | null) => void

const createPlugin = (view: EditorView, path: string, onCompared: ChangesListener) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stopWatching = watchBase(path)

  const compare = () => {
    clearTimeout(timer)
    timer = undefined
    const changes = currentChanges(view.state, path)
    if (changes === (view.state.field(changesField, false)?.changes ?? null)) return
    view.dispatch({ effects: setChanges.of(changes) })
    onCompared(view, changes)
  }

  const compareSoon = (delay: number) => {
    clearTimeout(timer)
    timer = setTimeout(compare, delay)
  }

  const stopSettings = useSettings.subscribe((state, before) => {
    if (state.editorChangeMarks !== before.editorChangeMarks) view.dispatch({})
  })
  const stop = useGitEditor.subscribe((state, before) => {
    if (state.bases[path] !== before.bases[path]) compareSoon(0)
  })
  // A plugin may not dispatch while the view is being set up.
  compareSoon(0)

  return {
    // Typing only moves the marks along; the lines are compared once it stops for a moment.
    update(update: ViewUpdate) {
      if (update.docChanged) compareSoon(COMPARE_MS)
    },
    destroy: () => {
      clearTimeout(timer)
      stop()
      stopSettings()
      stopWatching()
    }
  }
}

const tint = (token: string) => `color-mix(in srgb, var(${token}) 25%, var(--background))`

const theme = EditorView.theme({
  '.cm-changeGutter': { width: '9px', cursor: 'pointer' },
  '.cm-changeGutter .cm-gutterElement': { position: 'relative', padding: '0' },
  '.cm-changeMark': { position: 'absolute', left: '2px', top: '0', bottom: '0', width: '3px', boxSizing: 'border-box' },
  '.cm-changeGutter .cm-gutterElement:hover .cm-changeMark': { width: '5px' },
  '.cm-changeMark-added': { backgroundColor: 'var(--git-added)' },
  '.cm-changeMark-changed': { backgroundColor: 'var(--git-modified)' },
  '.cm-changeMark-added.cm-changeMark-staged': {
    backgroundColor: tint('--git-added'),
    border: '1px solid var(--git-added)',
    borderWidth: '0 1px'
  },
  '.cm-changeMark-changed.cm-changeMark-staged': {
    backgroundColor: tint('--git-modified'),
    border: '1px solid var(--git-modified)',
    borderWidth: '0 1px'
  },
  '.cm-changeMark-removedAbove, .cm-changeMark-removedBelow': {
    bottom: 'auto',
    top: '-4px',
    width: '0',
    borderLeft: '5px solid var(--git-deleted)',
    borderTop: '4px solid transparent',
    borderBottom: '4px solid transparent'
  },
  '.cm-changeGutter .cm-gutterElement:hover .cm-changeMark-removedAbove, .cm-changeGutter .cm-gutterElement:hover .cm-changeMark-removedBelow':
    { width: '0', borderLeftWidth: '8px' },
  '.cm-changeMark-removedBelow': { top: 'auto', bottom: '-4px' },
  '.cm-changeMark-removedAbove.cm-changeMark-staged, .cm-changeMark-removedBelow.cm-changeMark-staged': {
    borderLeftColor: 'color-mix(in srgb, var(--git-deleted) 45%, var(--background))'
  }
})

type MarksOptions = {
  onCompared: ChangesListener
  onClick: (view: EditorView, line: number) => void
}

export const trackChanges = (path: string, onCompared: ChangesListener): Extension => [
  changesField,
  ViewPlugin.define((view) => createPlugin(view, path, onCompared))
]

const gutterOf = (onClick: MarksOptions['onClick']) =>
  gutter({
    class: 'cm-changeGutter',
    markers: (view) =>
      useSettings.getState().editorChangeMarks ? view.state.field(changesField).marks : RangeSet.empty,
    domEventHandlers: {
      mousedown: (view, block, event) => {
        if (!(event instanceof MouseEvent) || event.button !== 0) return false
        const line = view.state.doc.lineAt(block.from)
        const isMarked = view.state.field(changesField).marks.iter(line.from).from === line.from
        if (!isMarked) return false
        event.preventDefault()
        onClick(view, line.number - 1)
        return true
      }
    }
  })

export const changeMarks = (path: string, { onCompared, onClick }: MarksOptions): Extension => [
  gitView.of({ path, docId: path, side: 'shown' }),
  trackChanges(path, onCompared),
  gutterOf(onClick),
  theme
]
