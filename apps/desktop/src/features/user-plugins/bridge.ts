const MAX_CALL_CHARS = 1024 * 1024
const MAX_NAME_CHARS = 64

export type FrameTheme = { kind: 'dark' | 'light'; css: Record<string, string> }

export type FrameMessage =
  | { type: 'ready' }
  | { type: 'pong'; ping: number }
  | { type: 'call'; id: number; call: string; args: string }
  | { type: 'refused'; id: number }

export type FrameAnswer = { ok: true; value: unknown } | { ok: false; error: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// Everything in `data` is the plugin's word. It never says who it is: the caller knows that from the frame.
export const readMessage = (data: unknown): FrameMessage | null => {
  if (!isRecord(data) || data.mood !== 1) return null
  if (data.ready === true) return { type: 'ready' }
  if (typeof data.pong === 'number') return { type: 'pong', ping: data.pong }
  const { id, call } = data
  if (typeof id !== 'number' || !Number.isSafeInteger(id)) return null
  if (typeof call !== 'string' || call.length > MAX_NAME_CHARS) return { type: 'refused', id }
  if (data.args !== undefined && !isRecord(data.args)) return { type: 'refused', id }
  try {
    const args = JSON.stringify(data.args ?? {})
    return args.length > MAX_CALL_CHARS ? { type: 'refused', id } : { type: 'call', id, call, args }
  } catch {
    // A structured clone can carry cycles and BigInts, which JSON cannot.
    return { type: 'refused', id }
  }
}

export const answerMessage = (id: number, answer: FrameAnswer) => ({ mood: 1, id, ...answer })

export const pingMessage = (ping: number) => ({ mood: 1, ping })

export const eventMessage = (event: 'context' | 'theme', value: unknown) => ({ mood: 1, event, value })

// The app's own fonts are not in the frame, so the system font stands in for them.
export const withSystemFont = (family: string) =>
  `${family.replace(/,?\s*(sans-serif|monospace)\s*$/, '')}, ${family.includes('mono') ? 'ui-monospace, monospace' : 'system-ui, sans-serif'}`

export const frameName = (theme: FrameTheme) => JSON.stringify({ theme })

type Subscriber = (event: MessageEvent) => void

const frames = new Map<MessageEventSource, Subscriber>()

const route = (event: MessageEvent) => {
  const subscriber = event.source === null ? undefined : frames.get(event.source)
  if (typeof subscriber === 'function') subscriber(event)
}

// One listener for every frame: the window that sent a message picks the frame, and with it the plugin.
export const listenToFrame = (source: MessageEventSource, subscriber: Subscriber) => {
  if (frames.size === 0) window.addEventListener('message', route)
  frames.set(source, subscriber)
  return () => {
    if (frames.get(source) === subscriber) frames.delete(source)
    if (frames.size === 0) window.removeEventListener('message', route)
  }
}
