import type { ChangeScope, ChangesView } from '@mood-code/protocol'
import { create } from 'zustand'

type ChangesState = { changes: Record<string, ChangesView> }

const useChanges = create<ChangesState>(() => ({ changes: {} }))

function keyOf(threadId: string, scope: ChangeScope) {
  return scope.type === 'turn' ? `${threadId}:turn:${scope.turn}` : `${threadId}:${scope.type}`
}

export function setChanges(threadId: string, scope: ChangeScope, changes: ChangesView) {
  useChanges.setState((state) => ({ changes: { ...state.changes, [keyOf(threadId, scope)]: changes } }))
}

export function useScopeChanges(threadId: string, scope: ChangeScope) {
  return useChanges((state) => state.changes[keyOf(threadId, scope)])
}

export function resetChanges() {
  useChanges.setState({ changes: {} })
}
