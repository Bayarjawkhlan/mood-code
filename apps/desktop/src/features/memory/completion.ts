import { autocompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { MemoryNote } from '@/lib/ipc'

export type LinkTarget = Pick<MemoryNote, 'path' | 'title' | 'label'>

const SHOWN = 30

const rank = (note: LinkTarget, needle: string) => {
  const title = note.title.toLowerCase()
  if (title.startsWith(needle)) return 0
  if (title.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(needle))) return 1
  return `${title}\n${note.path}\n${note.label}`.toLowerCase().includes(needle) ? 2 : null
}

export const linkTargets = (notes: ReadonlyArray<LinkTarget>, typed: string, own: string | null) => {
  const needle = typed.trim().toLowerCase()
  return notes
    .flatMap((note) => {
      const place = note.path === own ? null : rank(note, needle)
      return place === null ? [] : [{ note, place }]
    })
    .sort((a, b) => a.place - b.place || a.note.title.localeCompare(b.note.title))
    .slice(0, SHOWN)
    .map(({ note }) => note)
}

export const openLinkAt = (before: string) => {
  const start = before.lastIndexOf('[[')
  if (start === -1) return null
  const typed = before.slice(start + 2)
  return /[[\]|#]/.test(typed) ? null : { start: start + 2, typed }
}

const noteLinkSource =
  (notes: () => ReadonlyArray<LinkTarget>, own: string | null) =>
  (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos)
    const open = openLinkAt(line.text.slice(0, context.pos - line.from))
    if (!open) return null
    const from = line.from + open.start
    const options: Array<Completion> = linkTargets(notes(), open.typed, own).map((note) => ({
      label: note.title,
      detail: note.label === note.title ? note.path : note.label,
      apply: (view, _completion, start, end) => {
        const after = view.state.sliceDoc(end, end + 2)
        // The editor closes brackets as they are typed, so the ones already there are taken over.
        const closed = after === ']]' ? 2 : after.startsWith(']') ? 1 : 0
        const insert = `${note.path}]]`
        view.dispatch({
          changes: { from: start, to: end + closed, insert },
          selection: { anchor: start + insert.length },
          userEvent: 'input.complete'
        })
      }
    }))
    return options.length === 0 ? null : { from, options, filter: false }
  }

const completionTheme = EditorView.theme({
  '.cm-tooltip.cm-tooltip-autocomplete': {
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    boxShadow: '0 8px 24px rgb(0 0 0 / 0.2)',
    overflow: 'hidden'
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    minWidth: '18rem',
    maxWidth: '32rem',
    maxHeight: '18rem',
    padding: '4px',
    fontFamily: 'var(--font-sans)',
    fontSize: '13px'
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'baseline',
    gap: '10px',
    padding: '3px 8px',
    borderRadius: 'var(--radius)',
    lineHeight: '1.5'
  },
  '.cm-completionLabel': { flexShrink: '0', whiteSpace: 'nowrap' },
  '.cm-completionDetail': {
    marginLeft: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontStyle: 'normal',
    color: 'var(--muted-foreground)'
  }
})

export const noteLinkCompletion = (notes: () => ReadonlyArray<LinkTarget>, own: string | null): Extension => [
  autocompletion({ override: [noteLinkSource(notes, own)], icons: false }),
  completionTheme
]
