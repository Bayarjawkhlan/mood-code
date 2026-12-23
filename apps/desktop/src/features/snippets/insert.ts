import { pickedCompletion } from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { languageNameOf } from '@/features/editor/extensions'
import { useEditor } from '@/features/editor/store'
import { useSettings } from '@/features/settings/store'
import { projectRootOf } from '@/features/workspace/utils'
import { languageId, matchingSnippets } from './library'
import type { SnippetMatch } from './library'
import { parseSnippet, variablesIn } from './parse'
import { insertSnippet } from './session'
import type { UserSnippet } from './types'
import { snippetVariable } from './variables'

export const languageOf = (path: string) => languageId(languageNameOf(path, useEditor.getState().languages[path]))

const readClipboard = () =>
  navigator.clipboard.readText().catch((error: unknown) => {
    console.error('Could not read the clipboard', error)
    return ''
  })

type Target = { from: number; to: number }

const putIn = (
  view: EditorView,
  path: string,
  body: string,
  targets: ReadonlyArray<Target>,
  clipboard: string,
  completion?: Completion
) => {
  const place = { state: view.state, path, root: projectRootOf(path), clipboard, now: new Date() }
  return insertSnippet(view, {
    snippet: body,
    targets,
    variable: (name, target, index) => snippetVariable(place, name, target, index),
    ...(completion && { annotations: pickedCompletion.of(completion) })
  })
}

export const insertUserSnippet = (
  view: EditorView,
  path: string,
  { body }: UserSnippet,
  targets: ReadonlyArray<Target>,
  completion?: Completion
) => {
  if (!variablesIn(parseSnippet(body)).includes('CLIPBOARD')) return putIn(view, path, body, targets, '', completion)
  const { doc } = view.state
  void readClipboard().then((clipboard) => {
    // Typed on meanwhile: the places it was meant for are not there any more.
    if (view.dom.isConnected && view.state.doc.eq(doc)) putIn(view, path, body, targets, clipboard, completion)
  })
  return true
}

// Every cursor behind the same typed letters takes part.
export const targetsOf = ({ selection, doc }: EditorState, from: number, to: number): Array<Target> => {
  const { main, ranges } = selection
  const typed = doc.sliceString(from, main.head)
  return ranges
    .filter(
      (range) =>
        range === main || (range.empty && doc.sliceString(Math.max(range.head - typed.length, 0), range.head) === typed)
    )
    .map(({ head }) => ({ from: head - typed.length, to: Math.min(head + to - main.head, doc.length) }))
}

const preview =
  ({ body, description }: UserSnippet) =>
  () => {
    const dom = document.createElement('div')
    dom.className = 'cm-snippet-info'
    if (description) dom.append(Object.assign(document.createElement('p'), { textContent: description }))
    dom.append(Object.assign(document.createElement('pre'), { className: 'cm-snippet-preview', textContent: body }))
    return dom
  }

const optionOf = (path: string, { snippet, prefix, typed }: SnippetMatch): Completion => ({
  label: prefix,
  detail: snippet.name === prefix ? undefined : snippet.name,
  type: 'snippet',
  info: preview(snippet),
  apply: (view, completion, _from, to) => {
    const { state } = view
    const targets = state.selection.main.empty ? targetsOf(state, to - typed, to) : state.selection.ranges
    insertUserSnippet(view, path, snippet, targets, completion)
  }
})

// Two sources, so what is typed in full stands above the other completions and the rest below them.
export const snippetCompletions =
  (path: string, isInLiteral: (state: EditorState, pos: number) => boolean) =>
  (kind: 'typed' | 'begun') =>
  ({ state, pos, explicit }: CompletionContext): CompletionResult | null => {
    const { snippets } = useSettings.getState()
    if (snippets.length === 0 || (!explicit && isInLiteral(state, pos))) return null
    const line = state.doc.lineAt(pos)
    // Asked for over selected text, a snippet goes around it, so all of them come first.
    const isAround = explicit && !state.selection.main.empty
    const before = isAround ? '' : line.text.slice(0, pos - line.from)
    const matches = matchingSnippets(snippets, languageOf(path), before, explicit).filter(
      ({ prefix, typed }) => (isAround || typed === prefix.length) === (kind === 'typed')
    )
    if (matches.length === 0) return null
    const typed = Math.max(...matches.map((match) => match.typed))
    return {
      from: pos - typed,
      filter: false,
      options: matches.map((match) => optionOf(path, match)),
      getMatch: (completion) => {
        const match = matches.find(({ prefix }) => prefix === completion.label)
        return match && match.typed > 0 ? [0, match.typed] : []
      }
    }
  }
