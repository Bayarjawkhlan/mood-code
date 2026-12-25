import type { SimulatorInput } from '@mood-code/protocol'

// The desktop refuses one more than this, and by then nobody remembers what the first tap was for.
export const MAX_WAITING = 8

export type SentInput = { id: number; input: SimulatorInput; startedAt: number | null }

export function addInput(queue: readonly SentInput[], id: number, input: SimulatorInput): SentInput[] | null {
  return queue.length >= MAX_WAITING ? null : [...queue, { id, input, startedAt: null }]
}

// One at a time: a swipe that comes before the last one is done would land on the wrong screen.
export function nextInput(queue: readonly SentInput[]): SentInput | null {
  const [first] = queue
  return first && first.startedAt === null ? first : null
}

export function startInput(queue: readonly SentInput[], id: number, now: number): SentInput[] {
  return queue.map((sent) => (sent.id === id ? { ...sent, startedAt: now } : sent))
}

// After a failure the rest was meant for a screen that never came.
export function endInput(queue: readonly SentInput[], id: number, failed: boolean): SentInput[] {
  return failed ? [] : queue.filter((sent) => sent.id !== id)
}

export function dropWaiting(queue: readonly SentInput[]): SentInput[] {
  return queue.filter((sent) => sent.startedAt !== null)
}

const LINK = /^[a-z][a-z0-9+.-]*:\/\/\S+$/i

export function linkOf(typed: string): string | null {
  const text = typed.trim()
  if (text === '' || /\s/.test(text)) return null
  if (LINK.test(text)) return text
  return /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?$|^localhost(:\d+)?([/?#]\S*)?$/i.test(text)
    ? `${/^localhost|^\d+(\.\d+){3}/i.test(text) ? 'http' : 'https'}://${text}`
    : null
}
