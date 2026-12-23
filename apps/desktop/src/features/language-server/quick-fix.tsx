import type { EditorView } from '@codemirror/view'
import { msg, plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { viewOf } from '@/features/editor/view'
import { originAt } from '@/features/navigation/lookup'
import { registerCommands } from '@/features/shortcuts/store'
import type { Command } from '@/features/shortcuts/types'
import { keys } from '@/features/shortcuts/utils'
import { actionsAt, fixAlike, fixAll, organizeImports, runAction } from './actions'
import type { OfferedAction } from './actions'
import type { EditOutcome } from './apply'
import { ActionMenu } from './components/action-menu'
import { closeCards, sayAt, showCard } from './extensions'
import { missingHelp, offers, serverErrorText } from './utils'

const failed = (error: unknown) => {
  const reason = serverErrorText(error)
  toast.error(t`Could not make the change: ${reason}`)
}

const run = async (view: EditorView, path: string, offered: OfferedAction, isForAll: boolean) => {
  closeCards(view)
  try {
    if (!isForAll) {
      const outcome = await runAction(path, offered)
      if (outcome === 'nothing') sayAt(view, view.state.selection.main.head, t`That changed nothing.`)
      return
    }
    const { done, total } = await fixAlike(path, offered)
    const problems = plural(total, { one: '# problem', other: '# problems' })
    if (done < total) toast.info(t`Fixed ${done} of ${problems}. Do it again for the rest.`)
  } catch (error) {
    failed(error)
  }
}

const showFixes = async (view: EditorView) => {
  const { from, to, head } = view.state.selection.main
  const origin = originAt(view, head)
  if (!origin) return
  const { path } = origin
  if (view.state.readOnly) return sayAt(view, head, t`This file is open for reading only.`)
  if (!offers(path, 'codeActionProvider')) return sayAt(view, head, missingHelp(path))
  const { doc } = view.state
  try {
    const actions = await actionsAt(path, from, to)
    if (view.state.doc !== doc) return
    if (actions.length === 0) return sayAt(view, head, t`No quick fixes here`)
    showCard(view, head, () => (
      <ActionMenu
        actions={actions}
        onPick={(offered, isForAll) => void run(view, path, offered, isForAll)}
        onClose={() => closeCards(view)}
      />
    ))
  } catch (error) {
    failed(error)
  }
}

export const openQuickFixes = (view: EditorView) => void showFixes(view)

const runOnFile = async (
  view: EditorView,
  work: (path: string) => Promise<EditOutcome | null>,
  noneText: () => string,
  sameText: () => string
) => {
  const { head } = view.state.selection.main
  const origin = originAt(view, head)
  if (!origin) return
  if (view.state.readOnly) return sayAt(view, head, t`This file is open for reading only.`)
  if (!offers(origin.path, 'codeActionProvider')) return sayAt(view, head, missingHelp(origin.path))
  try {
    const outcome = await work(origin.path)
    if (outcome === null) sayAt(view, head, noneText())
    else if (outcome === 'nothing') sayAt(view, head, sameText())
  } catch (error) {
    failed(error)
  }
}

export const organizeImportsIn = (view: EditorView) =>
  void runOnFile(
    view,
    organizeImports,
    () => t`The language server of this file cannot organize imports.`,
    () => t`The imports are in order already.`
  )

export const fixAllIn = (view: EditorView) =>
  void runOnFile(
    view,
    fixAll,
    () => t`Nothing here can be fixed all at once.`,
    () => t`There was nothing to fix.`
  )

const viewCommand = (
  id: string,
  title: Command['title'],
  combo: string | null,
  action: (view: EditorView) => void
): Command => ({
  id,
  title,
  category: 'Editor',
  defaultKeys: combo === null ? null : keys(combo),
  when: 'editor',
  run: ({ target }) => {
    const view = viewOf(target)
    if (view) action(view)
  }
})

registerCommands([
  viewCommand('editor.quickFix', msg`Quick fix`, 'Meta+Period', openQuickFixes),
  viewCommand('editor.organizeImports', msg`Organize imports`, 'Alt+Shift+KeyO', organizeImportsIn),
  viewCommand('editor.fixAll', msg`Fix all problems in this file`, null, fixAllIn)
])
