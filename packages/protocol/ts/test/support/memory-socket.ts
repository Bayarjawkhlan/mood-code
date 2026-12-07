import type { WebSocketLike } from '../../client/index.ts'

type Listener = (event: unknown) => void
type Frame = string | Uint8Array

export type DesktopEnd = {
  send: (frame: Frame) => void
  close: (code: number, reason?: string) => void
  onFrame: (listener: (frame: Frame) => void) => void
  onClose: (listener: (code: number, reason: string) => void) => void
  tap: (intercept: (frame: Frame) => Frame | null) => void
}

// A socket pair that delivers frames asynchronously, like a real WebSocket, so ordering bugs show up in tests.
export function memorySocketPair(): { device: WebSocketLike; desktop: DesktopEnd } {
  const listeners = new Map<string, Set<Listener>>()
  const desktopFrameListeners: Array<(frame: Frame) => void> = []
  const desktopCloseListeners: Array<(code: number, reason: string) => void> = []
  let intercept: (frame: Frame) => Frame | null = (frame) => frame
  let readyState = 0

  const emit = (type: string, event: unknown) => {
    for (const listener of listeners.get(type) ?? []) listener(event)
  }

  const shutdown = (code: number, reason: string) => {
    if (readyState === 3) return
    readyState = 3
    setTimeout(() => {
      emit('close', { code, reason })
      for (const listener of desktopCloseListeners) listener(code, reason)
    })
  }

  const toDevicePayload = (frame: Frame) => (typeof frame === 'string' ? frame : frame.slice().buffer)

  const device: WebSocketLike = {
    get readyState() {
      return readyState
    },
    binaryType: 'blob',
    send(frame) {
      if (readyState !== 1) throw new Error('socket is not open')
      const copy = typeof frame === 'string' ? frame : frame.slice()
      setTimeout(() => {
        const delivered = intercept(copy)
        if (delivered !== null) for (const listener of desktopFrameListeners) listener(delivered)
      })
    },
    close(code = 1000, reason = '') {
      shutdown(code, reason)
    },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set()
      set.add(listener)
      listeners.set(type, set)
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener)
    }
  }

  const desktop: DesktopEnd = {
    send(frame) {
      if (readyState !== 1) return
      setTimeout(() => emit('message', { data: toDevicePayload(frame) }))
    },
    close: (code, reason = '') => shutdown(code, reason),
    onFrame: (listener) => desktopFrameListeners.push(listener),
    onClose: (listener) => desktopCloseListeners.push(listener),
    tap(next) {
      intercept = next
    }
  }

  setTimeout(() => {
    readyState = 1
    emit('open', {})
  })
  return { device, desktop }
}
