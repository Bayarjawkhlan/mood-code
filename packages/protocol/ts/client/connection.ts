import { CLOSE_CODES, MAX_FRAME_BYTES } from '../index.ts'
import type { Envelope } from '../index.ts'
import { deviceCiphers, deviceHs1, generateKeyPair, systemRandomBytes } from './crypto.ts'
import type { DeviceMode, KeyPair, RandomBytes } from './crypto.ts'
import { utf8Decode, utf8Encode, wipe } from './encoding.ts'
import { parseEnvelope } from './envelope.ts'
import { ConnectionClosedError, HandshakeError } from './errors.ts'

export type SocketEvent = { readonly data?: unknown; readonly code?: number; readonly reason?: string }

type SocketEventType = 'open' | 'message' | 'close' | 'error'

// Method syntax and `unknown` events keep the DOM and Node WebSocket types assignable without an adapter.
/* oxlint-disable typescript/method-signature-style */
export type WebSocketLike = {
  readonly readyState: number
  binaryType: string
  send(data: string | Uint8Array<ArrayBuffer>): void
  close(code?: number, reason?: string): void
  addEventListener(type: SocketEventType, listener: (event: unknown) => void): void
  removeEventListener(type: SocketEventType, listener: (event: unknown) => void): void
}
/* oxlint-enable typescript/method-signature-style */

function socketEvent(event: unknown): SocketEvent {
  return typeof event === 'object' && event !== null ? event : {}
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

// A WebSocket close reason may hold at most 123 bytes of UTF-8.
function closeReason(message: string): string {
  let reason = message.slice(0, 120)
  while (utf8Encode(reason).length > 123) reason = reason.slice(0, -1)
  return reason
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
      handshake?.discard()
      handshake = null
      socket.removeEventListener('open', start)
      socket.removeEventListener('message', onMessage)
      socket.removeEventListener('close', onClose)
      if (closeCode !== undefined) socket.close(closeCode, closeReason(error.message))
      reject(error)
    }

    function start() {
      let ephemeral: KeyPair | null = null
      try {
        ephemeral = generateKeyPair(options.randomBytes ?? systemRandomBytes)
        handshake = deviceHs1({
          desktopPublicKey: options.desktopPublicKey,
          deviceKey: options.deviceKey,
          ephemeral,
          mode: options.mode,
          protocolVersion: options.protocolVersion
        })
        socket.send(handshake.hs1)
      } catch (error) {
        fail(asError(error), CLOSE_CODES.badFrame)
      } finally {
        wipe(ephemeral?.secretKey)
      }
    }

    function finishHandshake(data: unknown) {
      if (failed || !handshake) return
      const pending = handshake
      handshake = null
      if (typeof data !== 'string') {
        return fail(new HandshakeError('unexpectedFrame', 'expected a text handshake frame'), CLOSE_CODES.badFrame)
      }
      let result: ReturnType<typeof pending.finish>
      try {
        result = pending.finish(data)
      } catch (error) {
        const refused = error instanceof HandshakeError && error.failure === 'refused'
        return fail(asError(error), refused ? undefined : CLOSE_CODES.badFrame)
      }
      clearTimeout(timer)
      socket.removeEventListener('open', start)
      channel = createChannel(socket, result.deviceId, deviceCiphers(result.keys))
      resolve(channel.api)
    }

    function onMessage(raw: unknown) {
      const data = socketEvent(raw).data
      if (channel) return channel.receive(data)
      try {
        finishHandshake(data)
      } catch (error) {
        fail(asError(error), CLOSE_CODES.badFrame)
      }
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

  const abort = (message: string) => {
    const reason = closeReason(message)
    socket.close(CLOSE_CODES.badFrame, reason)
    finish(CLOSE_CODES.badFrame, reason)
  }

  const receive = (data: unknown) => {
    const frame = frameBytes(data)
    if (!frame || frame.length > MAX_FRAME_BYTES) return abort('expected a binary frame within the size limit')
    let plaintext: Uint8Array
    try {
      plaintext = ciphers.opener.open(frame)
    } catch {
      return abort('frame did not decrypt')
    }
    const envelope = parseEnvelope(utf8Decode(plaintext))
    if (handlers) handlers.envelope(envelope)
    else pending.push(envelope)
  }

  return {
    receive(data) {
      if (closed) return
      try {
        receive(data)
      } catch (error) {
        abort(asError(error).message)
      }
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
