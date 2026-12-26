import type { QueuedPromptView } from '@mood-code/protocol'

// `beforeId` for one step in either direction; undefined when the prompt is already at that end.
export function moveTarget(
  queue: readonly Pick<QueuedPromptView, 'id'>[],
  id: string,
  step: -1 | 1
): string | null | undefined {
  const at = queue.findIndex((item) => item.id === id)
  if (at === -1 || at + step < 0 || at + step >= queue.length) return undefined
  return queue[step === -1 ? at - 1 : at + 2]?.id ?? null
}
