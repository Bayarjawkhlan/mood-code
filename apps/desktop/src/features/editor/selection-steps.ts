import { selectParentSyntax } from '@codemirror/commands'
import { Annotation, StateField } from '@codemirror/state'
import type { EditorSelection, StateCommand } from '@codemirror/state'

const step = Annotation.define<'wider' | 'narrower'>()

const widened = StateField.define<ReadonlyArray<EditorSelection>>({
  create: () => [],
  update: (before, transaction) => {
    switch (transaction.annotation(step)) {
      case 'wider':
        return [...before, transaction.startState.selection]
      case 'narrower':
        return before.slice(0, -1)
      default:
        return before.length > 0 && (transaction.docChanged || transaction.selection) ? [] : before
    }
  }
})

export const selectionSteps = widened

export const expandSelection: StateCommand = ({ state, dispatch }) =>
  selectParentSyntax({
    state,
    dispatch: (transaction) => {
      const { selection } = transaction
      if (!selection || selection.eq(state.selection)) return
      dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select', annotations: step.of('wider') }))
    }
  })

export const shrinkSelection: StateCommand = ({ state, dispatch }) => {
  const selection = state.field(widened, false)?.at(-1)
  if (!selection) return false
  dispatch(state.update({ selection, scrollIntoView: true, userEvent: 'select', annotations: step.of('narrower') }))
  return true
}
