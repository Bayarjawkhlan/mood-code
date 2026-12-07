import type { WebSocketLike } from '@mood-code/protocol/client'

import { MOCK_DESKTOP } from '@/dev/flag'

export type SocketFactory = (url: string) => WebSocketLike

type Listener = (event: unknown) => void

function realSocket(url: string): WebSocketLike {
  return new WebSocket(url) as unknown as WebSocketLike
}

let factory: SocketFactory = realSocket

export function setSocketFactory(next: SocketFactory) {
  if (MOCK_DESKTOP) factory = next
}

export function openSocket(url: string): WebSocketLike {
  return factory(url)
}

// Any throw while handling a desktop frame (a malformed envelope, a bad reply) lands here instead of crashing the app.
export function guardSocket(socket: WebSocketLike, onFault: (error: unknown) => void): WebSocketLike {
  const wrapped = new Map<Listener, Listener>()
  return {
    get readyState() {
      return socket.readyState
    },
    get binaryType() {
      return socket.binaryType
    },
    set binaryType(value: string) {
      socket.binaryType = value
    },
    send: (data) => socket.send(data),
    close: (code, reason) => socket.close(code, reason),
    addEventListener(type, listener) {
      const guarded: Listener = (event) => {
        try {
          listener(event)
        } catch (error) {
          onFault(error)
        }
      }
      wrapped.set(listener, guarded)
      socket.addEventListener(type, guarded)
    },
    removeEventListener(type, listener) {
      const guarded = wrapped.get(listener)
      if (guarded) socket.removeEventListener(type, guarded)
    }
  }
}

const OPEN = 1

export type OpenedSocket = { socket: WebSocketLike; host: string }

export function openFirst(hosts: Array<string>, toUrl: (host: string) => string, timeoutMs = 6000) {
  return new Promise<OpenedSocket>((resolve, reject) => {
    const sockets: Array<{ host: string; socket: WebSocketLike }> = []
    const timers: Array<ReturnType<typeof setTimeout>> = []
    let failures = 0
    let done = false

    const finish = (winner: OpenedSocket | null) => {
      if (done) return
      done = true
      for (const timer of timers) clearTimeout(timer)
      for (const entry of sockets) if (entry.socket !== winner?.socket) safeClose(entry.socket)
      if (winner) resolve(winner)
      else reject(new UnreachableError(hosts))
    }

    hosts.forEach((host, index) => {
      timers.push(
        setTimeout(() => {
          if (done) return
          let socket: WebSocketLike
          try {
            socket = openSocket(toUrl(host))
          } catch {
            failures++
            if (failures === hosts.length) finish(null)
            return
          }
          sockets.push({ host, socket })
          const onOpen = () => {
            socket.removeEventListener('open', onOpen)
            finish({ socket, host })
          }
          const onFail = () => {
            socket.removeEventListener('close', onFail)
            socket.removeEventListener('error', onFail)
            if (socket.readyState === OPEN) return
            failures++
            if (failures === hosts.length) finish(null)
          }
          socket.addEventListener('open', onOpen)
          socket.addEventListener('close', onFail)
          socket.addEventListener('error', onFail)
        }, index * 300)
      )
    })
    timers.push(setTimeout(() => finish(null), timeoutMs + hosts.length * 300))
  })
}

function safeClose(socket: WebSocketLike) {
  try {
    socket.close(1000, 'another address answered first')
  } catch {
    // The socket may not have opened; there is nothing left to close.
  }
}

export class UnreachableError extends Error {
  readonly hosts: Array<string>

  constructor(hosts: Array<string>) {
    super(`no address answered (${hosts.join(', ')})`)
    this.name = 'UnreachableError'
    this.hosts = hosts
  }
}
