import { CLOSE_CODES, MAX_FRAME_BYTES, type Envelope } from '../index.ts'
import {
  deviceCiphers,
  deviceHs1,
  generateKeyPair,
  systemRandomBytes,
  type DeviceMode,
  type KeyPair,
  type RandomBytes
} from './crypto.ts'
import { utf8Decode, utf8Encode } from './encoding.ts'
import { ConnectionClosedError, HandshakeError } from './errors.ts'

export type SocketEvent = { readonly data?: unknown; readonly code?: number; readonly reason?: string }

type SocketEventType = 'open' | 'message' | 'close' | 'error'

// Method syntax and `unknown` events keep the DOM and Node WebSocket types assignable without an adapter.
export type WebSocketLike = {
  readonly readyState: number
  binaryType: string
  send(data: string | Uint8Array<ArrayBuffer>): void
  close(code?: number, reason?: string): void
  addEventListener(type: SocketEventType, listener: (event: unknown) => void): void
  removeEventListener(type: SocketEventType, listener: (event: unknown) => void): void
}

function socketEvent(event: unknown): SocketEvent {
  return typeof event === 'object' && event !== null ? (event as SocketEvent) : {}
}

const CONNECTING = 0
const OPEN = 1

export type ChannelHandlers = {
  envelope: (envelope: Envelope) => void
  closed: (code: number, reason: string) => void
}

export type SecureChannel = {
  readonly deviceId: string
  send: (envelope: Envelope) => void
  listen: (handlers: ChannelHandlers) => void
  close: (code?: number, reason?: string) => void
}

export type HandshakeOptions = {
  desktopPublicKey: Uint8Array
  deviceKey: KeyPair
  mode: DeviceMode
  protocolVersion?: number
  randomBytes?: RandomBytes
  handshakeTimeoutMs?: number
}

export function frameBytes(data: unknown): Uint8Array | null {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  return null
}

// One message listener serves the handshake and the channel: some EventTarget shims also call listeners added
// while an event is being dispatched, which would hand hs2 to the channel as well.
export function openSecureChannel(socket: WebSocketLike, options: HandshakeOptions): Promise<SecureChannel> {
  socket.binaryType = 'arraybuffer'
  return new Promise((resolve, reject) => {
    let handshake: ReturnType<typeof deviceHs1> | null = null
    let channel: ChannelCore | null = null
    let failed = false
    const timer = setTimeout(
      () => fail(new HandshakeError('timeout', 'handshake timed out'), CLOSE_CODES.badFrame),
      options.handshakeTimeoutMs ?? 10_000
    )

    const fail = (error: Error, closeCode?: number) => {
      if (failed || channel) return
      failed = true
      clearTimeout(timer)
      socket.removeEventListener('open', start)
      socket.removeEventListener('message', onMessage)
      socket.removeEventListener('close', onClose)
      if (closeCode !== undefined) socket.close(closeCode, error.message.slice(0, 120))
      reject(error)
    }

    function start() {
      try {
        handshake = deviceHs1({
          desktopPublicKey: options.desktopPublicKey,
          deviceKey: options.deviceKey,
          ephemeral: generateKeyPair(options.randomBytes ?? systemRandomBytes),
          mode: options.mode,
          protocolVersion: options.protocolVersion
        })
        socket.send(handshake.hs1)
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)), CLOSE_CODES.badFrame)
      }
    }

    function onMessage(raw: unknown) {
      if (channel) return channel.receive(socketEvent(raw).data)
      if (failed || !handshake) return
      const data = socketEvent(raw).data
      if (typeof data !== 'string') {
        return fail(new HandshakeError('unexpectedFrame', 'expected a text handshake frame'), CLOSE_CODES.badFrame)
      }
      let result: ReturnType<typeof handshake.finish>
      try {
        result = handshake.finish(data)
      } catch (error) {
        const refused = error instanceof HandshakeError && error.failure === 'refused'
        return fail(
          error instanceof Error ? error : new Error(String(error)),
          refused ? undefined : CLOSE_CODES.badFrame
        )
      }
      clearTimeout(timer)
      socket.removeEventListener('open', start)
      channel = createChannel(socket, result.deviceId, deviceCiphers(result.keys))
      resolve(channel.api)
    }

    function onClose(raw: unknown) {
      const event = socketEvent(raw)
      if (channel) return channel.closed(event.code ?? 1006, event.reason ?? '')
      fail(new ConnectionClosedError(event.code ?? 1006, event.reason ?? ''))
    }

    socket.addEventListener('message', onMessage)
    socket.addEventListener('close', onClose)
    if (socket.readyState === OPEN) start()
    else if (socket.readyState === CONNECTING) socket.addEventListener('open', start)
    else fail(new ConnectionClosedError(1006, 'socket is not open'))
  })
}

type ChannelCore = {
  api: SecureChannel
  receive: (data: unknown) => void
  closed: (code: number, reason: string) => void
}

function createChannel(
  socket: WebSocketLike,
  deviceId: string,
  ciphers: ReturnType<typeof deviceCiphers>
): ChannelCore {
  let handlers: ChannelHandlers | null = null
  let pending: Array<Envelope> = []
  let closed: { code: number; reason: string } | null = null

  const finish = (code: number, reason: string) => {
    if (closed) return
    closed = { code, reason }
    handlers?.closed(code, reason)
  }

  const abort = (reason: string) => {
    socket.close(CLOSE_CODES.badFrame, reason)
    finish(CLOSE_CODES.badFrame, reason)
  }

  return {
    receive(data) {
      if (closed) return
      const frame = frameBytes(data)
      if (!frame || frame.length > MAX_FRAME_BYTES) return abort('expected a binary frame within the size limit')
      let envelope: Envelope
      try {
        envelope = JSON.parse(utf8Decode(ciphers.opener.open(frame))) as Envelope
      } catch {
        return abort('frame did not decrypt')
      }
      if (handlers) handlers.envelope(envelope)
      else pending.push(envelope)
    },
    closed: finish,
    api: {
      deviceId,
      send(envelope) {
        if (closed) throw new ConnectionClosedError(closed.code, closed.reason)
        socket.send(ciphers.sealer.seal(utf8Encode(JSON.stringify(envelope))) as Uint8Array<ArrayBuffer>)
      },
      listen(next) {
        handlers = next
        const queued = pending
        pending = []
        for (const envelope of queued) next.envelope(envelope)
        if (closed) next.closed(closed.code, closed.reason)
      },
      close(code = 1000, reason = '') {
        socket.close(code, reason)
        finish(code, reason)
      }
    }
  }
}
