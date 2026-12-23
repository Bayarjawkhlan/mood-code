import { Compartment, Prec, RangeSet, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, GutterMarker, ViewPlugin, gutter } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { longAgo } from '@/lib/dates'
import type { GitBlamedCommit } from '@/lib/ipc'
import { baseOf } from './base'
import { blameFile, stopBlame } from './blame'
import { currentChanges, setChanges } from './change-marks'
import type { Changes } from './changes'
import { openCard } from './commit-tooltip'
import { committedLine } from './lines'
import { useGitEditor } from './store'

type LineBlame = { commit: GitBlamedCommit | null; isFirst: boolean }

class BlameMark extends GutterMarker {
  override elementClass: string

  constructor(readonly blame: LineBlame) {
    super()
    this.elementClass = blame.isFirst ? 'cm-blameFirst' : ''
  }

  eq(other: BlameMark) {
    return other.blame.isFirst === this.blame.isFirst && other.blame.commit?.id === this.blame.commit?.id
  }

  toDOM() {
    const dom = document.createElement('div')
    dom.className = 'cm-blameCell'
    const { commit, isFirst } = this.blame
    if (!isFirst) return dom
    const name = document.createElement('span')
    name.className = 'cm-blameName'
    name.textContent = commit ? commit.author : t`Not committed`
    dom.append(name)
    if (commit) {
      const age = document.createElement('span')
      age.textContent = longAgo(commit.time * 1000, Date.now())
      dom.append(age)
      dom.title = commit.summary
    }
    return dom
  }
}

const marksOf = ({ doc, hunks }: Changes, byLine: ReadonlyMap<number, GitBlamedCommit>) => {
  const builder = new RangeSetBuilder<GutterMarker>()
  const before = committedLine(hunks)
  let last: string | null = null
  // A text that ends with a line break has an empty line after it that is in no commit.
  const count = doc.line(doc.lines).length === 0 ? doc.lines - 1 : doc.lines
  for (let line = 0; line < count; line++) {
    const old = before(line)
    const commit = old === null ? null : (byLine.get(old + 1) ?? null)
    const id = commit?.id ?? ''
    const { from } = doc.line(line + 1)
    builder.add(from, from, new BlameMark({ commit, isFirst: id !== last }))
    last = id
  }
  return builder.finish()
}

const setMarks = StateEffect.define<RangeSet<GutterMarker>>()

const marksField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(setMarks)) return effect.value
    return transaction.docChanged ? value.map(transaction.changes) : value
  }
})

const column = (path: string): Extension => [
  marksField,
  // Before the line numbers.
  Prec.highest(
    gutter({
      class: 'cm-blameGutter',
      markers: (view) => view.state.field(marksField),
      domEventHandlers: {
        mousedown: (view, block, event) => {
          if (!(event instanceof MouseEvent) || event.button !== 0) return false
          const { from } = view.state.doc.lineAt(block.from)
          const marker = view.state.field(marksField).iter(from)
          const base = baseOf(path)
          if (marker.from !== from || !(marker.value instanceof BlameMark) || base?.type !== 'known') return false
          const { commit } = marker.value.blame
          event.preventDefault()
          if (commit) openCard(view, from, { commit, root: base.root, path, hasFocus: true })
          return true
        }
      }
    })
  )
]

const columns = new Compartment()

let count = 0

const createPlugin = (view: EditorView, path: string) => {
  const lane = `file ${++count}`
  let isOn = false
  let isReading = false
  let isOver = false

  const fill = async () => {
    const base = baseOf(path)
    if (!isOn || base?.type !== 'known') return
    isReading = true
    try {
      const byLine = await blameFile(lane, base)
      const changes = currentChanges(view.state, path)
      if (isOver || !isOn || !byLine || changes?.base !== base) return
      view.dispatch({ effects: setMarks.of(marksOf(changes, byLine)) })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      toast.error(t`Could not read who changed this file: ${reason}`)
      useGitEditor.getState().setBlamed(path, false)
    } finally {
      isReading = false
    }
  }

  const sync = () => {
    const isWanted = useGitEditor.getState().blamed.has(path)
    if (isWanted === isOn || isOver) return
    isOn = isWanted
    if (!isOn && isReading) stopBlame(lane)
    view.dispatch({ effects: columns.reconfigure(isOn ? column(path) : []) })
    void fill()
  }

  const stop = useGitEditor.subscribe((state, before) => {
    if (state.blamed !== before.blamed) sync()
    else if (state.bases[path] !== before.bases[path]) void fill()
  })
  // The state may come back with the column of an earlier time, and a plugin may not dispatch while it is set up.
  queueMicrotask(() => {
    if (isOver) return
    isOn = useGitEditor.getState().blamed.has(path)
    view.dispatch({ effects: columns.reconfigure(isOn ? column(path) : []) })
    void fill()
  })

  return {
    update(update: ViewUpdate) {
      const isCompared = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(setChanges))
      )
      if (isOn && isCompared) queueMicrotask(() => void fill())
    },
    destroy: () => {
      isOver = true
      if (isReading) stopBlame(lane)
      stop()
    }
  }
}

const theme = EditorView.theme({
  '.cm-blameGutter': { color: 'var(--muted-foreground)', borderRight: '1px solid var(--border)', marginRight: '4px' },
  '.cm-blameGutter .cm-gutterElement': { padding: '0 8px', cursor: 'pointer' },
  '.cm-blameGutter .cm-gutterElement:hover': { color: 'var(--foreground)' },
  '.cm-blameCell': {
    display: 'flex',
    gap: '8px',
    width: '190px',
    whiteSpace: 'nowrap',
    fontFamily: 'var(--font-sans)',
    fontSize: '0.88em'
  },
  '.cm-blameName': { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-blameGutter .cm-blameFirst': { boxShadow: 'inset 0 1px 0 var(--border)' }
})

export const blameColumn = (path: string): Extension => [
  columns.of([]),
  ViewPlugin.define((view) => createPlugin(view, path)),
  theme
]
