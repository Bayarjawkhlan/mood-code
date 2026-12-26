import type { ChangeScope, ChatItemView } from '@mood-code/protocol'

import type { DiffScopeParams } from '@/stores/notes'

export function scopeParams(scope: ChangeScope): DiffScopeParams {
  return scope.type === 'turn' ? { scope: 'turn', turn: String(scope.turn) } : { scope: scope.type }
}

export function parseScope({ scope, turn }: Partial<DiffScopeParams>): ChangeScope {
  const number = Number(turn)
  if (scope === 'turn' && Number.isInteger(number) && number >= 0) return { type: 'turn', turn: number }
  return scope === 'thread' ? { type: 'thread' } : { type: 'uncommitted' }
}

export function lastFinishedTurn(items: readonly ChatItemView[]): number | null {
  const prompt = items.findLast((item) => item.kind === 'user' && item.turnChanges !== undefined)
  return prompt?.kind === 'user' ? (prompt.turnChanges?.turn ?? null) : null
}
