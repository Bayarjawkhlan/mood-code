import { StateEffect, StateField } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import type { EditorView, Tooltip } from '@codemirror/view'
import { msg, t } from '@lingui/core/macro'
import { viewOf } from '@/features/editor/view'
import { originAt } from '@/features/navigation/lookup'
import type { Origin } from '@/features/navigation/lookup'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { applyServerEdit } from './apply'
import { RenameField } from './components/rename-field'
import { sayAt } from './extensions'
import { toOffset, toPosition } from './protocol'
import { renderInto } from './render'
import { nowAsking } from './stale'
import type { LspPrepareRename, LspWorkspaceEdit } from './types'
import { askWhile, missingHelp, offers, readyClient, serverErrorText } from './utils'
import { serverEditOf } from './workspace-edit'

const setField = StateEffect.define<Tooltip | null>()

const field = StateField.define<Tooltip | null>({
  create: () => null,
  update: (value, transaction) => {
    for (const effect of transaction.effects) if (effect.is(setField)) return effect.value
    if (!value || !transaction.docChanged) return value
    return { ...value, pos: transaction.changes.mapPos(value.pos) }
  },
  provide: (self) => showTooltip.from(self)
})

export const renameSymbol: Extension = field

const posOf = (view: EditorView) => view.state.field(field, false)?.pos ?? null

const close = (view: EditorView, hasFocus: boolean) => {
  if (posOf(view) === null) return
  view.dispatch({ effects: setField.of(null) })
  if (hasFocus) view.focus()
}

export type RenameTarget = { name: string } | { reason: string }

// Whether the server renames this at all, and what it takes for the name.
const prepare = async ({ path, pos, word }: Origin, signal: AbortSignal): Promise<RenameTarget> => {
  const ready = readyClient(path, 'renameProvider')
  if (!ready) return { reason: missingHelp(path) }
  const provider = ready.client.serverCapabilities?.renameProvider
  if (typeof provider !== 'object' || !provider.prepareProvider) return { name: word }
  const { doc } = ready.file
  const params = { textDocument: { uri: ready.file.uri }, position: toPosition(doc, pos) }
  const found = await askWhile<LspPrepareRename>(ready.client, 'textDocument/prepareRename', params, signal)
  if (!found) return { reason: t`This cannot be renamed.` }
  if ('defaultBehavior' in found) return { name: word }
  if ('placeholder' in found) return { name: found.placeholder }
  return { name: doc.sliceString(toOffset(doc, found.start), toOffset(doc, found.end)) }
}

// An error text when nothing came of it, and null once the change is made or shown.
const submit = async (view: EditorView, path: string, from: string, to: string, signal: AbortSignal) => {
  const pos = posOf(view)
  const ready = readyClient(path, 'renameProvider')
  if (!ready || pos === null) return missingHelp(path)
  const { client, server, root, file } = ready
  const before = nowAsking()
  const params = { textDocument: { uri: file.uri }, position: toPosition(file.doc, pos), newName: to }
  const found = await askWhile<LspWorkspaceEdit | null>(client, 'textDocument/rename', params, signal)
  const label = { kind: 'rename', from, to } as const
  const outcome = await applyServerEdit(serverEditOf(found), { root, server, path, before, label, signal })
  if (signal.aborted) return null
  if (outcome === 'nothing') return t`The language server found nothing to rename.`
  close(view, outcome === 'applied')
  return null
}

const tooltipFor = (origin: Origin): Tooltip => ({
  pos: origin.pos,
  above: false,
  strictSide: false,
  create: (view) => {
    const dom = document.createElement('div')
    dom.className = 'cm-lsp-card'
    const unmount = renderInto(
      dom,
      <RenameField
        word={origin.word}
        prepare={(signal) => prepare(origin, signal)}
        onSubmit={(from, to, signal) =>
          submit(view, origin.path, from, to, signal).catch((error: unknown) => serverErrorText(error))
        }
        onRefuse={(reason) => {
          close(view, true)
          sayAt(view, Math.min(origin.pos, view.state.doc.length), reason)
        }}
        onClose={(hasFocus) => close(view, hasFocus)}
      />
    )
    return { dom, destroy: unmount }
  }
})

export const renameAtCursor = (view: EditorView) => {
  const pos = view.state.selection.main.head
  const origin = originAt(view, pos)
  if (!origin) return
  if (view.state.readOnly) return sayAt(view, pos, t`This file is open for reading only.`)
  if (!offers(origin.path, 'renameProvider')) return sayAt(view, pos, missingHelp(origin.path))
  if (!origin.word) return sayAt(view, pos, t`Put the cursor on a name first.`)
  const start = view.state.wordAt(pos)?.from ?? pos
  view.dispatch({ effects: setField.of(tooltipFor({ ...origin, pos: start })) })
}

registerCommands([
  {
    id: 'editor.renameSymbol',
    title: msg`Rename symbol`,
    category: 'Editor',
    defaultKeys: keys('F2'),
    when: 'editor',
    run: ({ target }) => {
      const view = viewOf(target)
      if (view) renameAtCursor(view)
    }
  }
])
