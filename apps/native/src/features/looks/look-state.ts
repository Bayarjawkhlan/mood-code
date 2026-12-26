export type LookState<L> = { look: L | null; error: string | null; isChanged: boolean }

export type LookAnswer<L> = { done: true } | { done: false; look: L | null }

export const NO_LOOK = { look: null, error: null, isChanged: false }

// An answer that did nothing brings the question as it is now. The old one is gone then, also when no new one came.
export function afterAnswer<L>(state: LookState<L>, answer: LookAnswer<L>): LookState<L> {
  return answer.done ? state : { look: answer.look, error: null, isChanged: true }
}
