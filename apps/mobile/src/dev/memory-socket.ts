import type { WebSocketLike } from '@mood-code/protocol/client'

type Listener = (event: unknown) => void
export type Frame = string | Uint8Array

export type DesktopEnd = {
  send: (frame: Frame) => void
  close: (code: number, reason?: string) => void
  onFrame: (listener: (frame: Frame) => void) => void
  onClose: (listener: (code: number, reason: string) => void) => void
}

// Ported from packages/protocol/ts/test/support/memory-socket.ts: frames are delivered asynchronously, like a socket.
export function memorySocketPair(openDelayMs: number): { device: WebSocketLike; desktop: DesktopEnd } {
  const listeners = new Map<string, Set<Listener>>()
  const frameListeners: Array<(frame: Frame) => void> = []
  const closeListeners: Array<(code: number, reason: string) => void> = []
  let readyState = 0

  const emit = (type: string, event: unknown) => {
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event)
  }

  const shutdown = (code: number, reason: string) => {
    if (readyState === 3) return
    readyState = 3
    setTimeout(() => {
      emit('close', { code, reason })
      for (const listener of closeListeners) listener(code, reason)
    })
  }

  const device: WebSocketLike = {
    get readyState() {
      return readyState
    },
    binaryType: 'blob',
    send(frame) {
      if (readyState !== 1) throw new Error('socket is not open')
      const copy = typeof frame === 'string' ? frame : frame.slice()
      setTimeout(() => {
        for (const listener of frameListeners) listener(copy)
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
      const data = typeof frame === 'string' ? frame : frame.slice().buffer
      setTimeout(() => emit('message', { data }))
    },
    close: (code, reason = '') => shutdown(code, reason),
    onFrame: (listener) => frameListeners.push(listener),
    onClose: (listener) => closeListeners.push(listener)
  }

  setTimeout(() => {
    readyState = 1
    emit('open', {})
  }, openDelayMs)
  return { device, desktop }
}

export function unreachableSocket(delayMs: number): WebSocketLike {
  const listeners = new Map<string, Set<Listener>>()
  let readyState = 0
  setTimeout(() => {
    readyState = 3
    for (const listener of [...(listeners.get('error') ?? [])]) listener({})
    for (const listener of [...(listeners.get('close') ?? [])]) listener({ code: 1006, reason: '' })
  }, delayMs)
  return {
    get readyState() {
      return readyState
    },
    binaryType: 'blob',
    send() {
      throw new Error('socket is not open')
    },
    close() {
      readyState = 3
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
}
