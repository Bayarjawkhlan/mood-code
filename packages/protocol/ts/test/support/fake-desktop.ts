import {
  HandshakeError,
  desktopCiphers,
  generateKeyPair,
  hsErrorFrame,
  isSupportedVersion,
  openHs1,
  parseHs1,
  systemRandomBytes,
  toBase64Url,
  unsupportedVersionFrame,
  utf8Decode,
  utf8Encode
} from '../../client/index.ts'
import type { Acceptance, KeyPair } from '../../client/index.ts'
import { CAPABILITY_THREADS, CLOSE_CODES, PROTOCOL_VERSION } from '../../index.ts'
import type { Command, CommandResult, Envelope, Event, ProtocolError } from '../../index.ts'
import type { DesktopEnd } from './memory-socket.ts'

export type FakeDesktopState = {
  key: KeyPair
  devices: Map<string, Uint8Array>
  pairTokens: Map<string, Uint8Array>
  paired: number
}

export function fakeDesktopState(): FakeDesktopState {
  return { key: generateKeyPair(), devices: new Map(), pairTokens: new Map(), paired: 0 }
}

type Answer = { result: CommandResult } | { error: ProtocolError } | null

export function serveFakeDesktop(socket: DesktopEnd, state: FakeDesktopState, events: Array<Event> = []) {
  let ciphers: ReturnType<typeof desktopCiphers> | null = null
  let greeted = false

  const send = (envelope: Envelope) => {
    if (ciphers) socket.send(ciphers.sealer.seal(utf8Encode(JSON.stringify(envelope))))
  }

  const answer = (command: Command): Answer => {
    switch (command.type) {
      case 'ping':
        return { result: { type: 'ping', serverTime: Date.now() } }
      case 'listProjects':
        return {
          result: {
            type: 'listProjects',
            projects: [
              {
                id: 'proj-1',
                name: 'Mood Code',
                path: '/p',
                shortName: 'MC',
                color: 'violet',
                pinned: true,
                archived: false
              }
            ]
          }
        }
      case 'watchThread':
        setTimeout(() => {
          for (const event of events) send({ protocolVersion: PROTOCOL_VERSION, kind: 'event', event })
        })
        return { result: { type: 'watchThread' } }
      case 'interrupt':
        return null
      case 'getThread':
        return { error: { code: 'notFound', message: `no thread ${command.threadId}`, retryable: false } }
      default:
        return { error: { code: 'unknownCommand', message: command.type, retryable: false } }
    }
  }

  const handshake = (raw: string) => {
    const received = parseHs1(raw)
    if (!isSupportedVersion(received.frame.protocolVersion)) {
      socket.send(unsupportedVersionFrame(received.frame.protocolVersion))
      socket.close(CLOSE_CODES.unsupportedVersion)
      return
    }
    let pairSecret: Uint8Array | null = null
    if (received.tokenId) {
      const token = toBase64Url(received.tokenId)
      pairSecret = state.pairTokens.get(token) ?? null
      state.pairTokens.delete(token)
      if (!pairSecret) {
        socket.send(hsErrorFrame('notFound', 'unknown pairing token'))
        socket.close(CLOSE_CODES.revoked)
        return
      }
    }
    const opened = openHs1(received, state.key, pairSecret)
    const acceptance: Acceptance =
      opened.payload.mode === 'pair'
        ? { mode: 'pair', deviceId: `dev-${state.paired + 1}` }
        : { mode: 'connect', storedPublicKey: state.devices.get(opened.payload.deviceId) ?? null }
    let accepted: ReturnType<typeof opened.accept>
    try {
      accepted = opened.accept(state.key, generateKeyPair(), acceptance)
    } catch (error) {
      if (!(error instanceof HandshakeError) || error.failure !== 'unknownDevice') throw error
      socket.send(hsErrorFrame('notFound', 'unknown device'))
      socket.close(CLOSE_CODES.revoked)
      return
    }
    if (acceptance.mode === 'pair') {
      state.paired++
      state.devices.set(acceptance.deviceId, opened.devicePublicKey)
    }
    ciphers = desktopCiphers(accepted.keys)
    socket.send(accepted.hs2)
  }

  socket.onFrame((frame) => {
    try {
      if (!ciphers) {
        if (typeof frame !== 'string') throw new Error('expected hs1 text')
        handshake(frame)
        return
      }
      if (typeof frame === 'string') throw new Error('expected a binary frame')
      const envelope = JSON.parse(utf8Decode(ciphers.opener.open(frame))) as Envelope
      if (envelope.kind !== 'request') return
      if (!greeted && envelope.command.type !== 'hello') throw new Error('first frame must be hello')
      if (envelope.command.type === 'hello') {
        greeted = true
        send({
          protocolVersion: PROTOCOL_VERSION,
          kind: 'reply',
          id: envelope.id,
          outcome: {
            status: 'ok',
            result: {
              type: 'hello',
              appVersion: '0.1.0',
              machineName: 'Test Mac',
              protocolVersion: PROTOCOL_VERSION,
              capabilities: [CAPABILITY_THREADS],
              desktopReady: true,
              serverTime: Date.now()
            }
          }
        })
        return
      }
      const outcome = answer(envelope.command)
      if (!outcome) return
      send({
        protocolVersion: PROTOCOL_VERSION,
        kind: 'reply',
        id: envelope.id,
        outcome: 'result' in outcome ? { status: 'ok', ...outcome } : { status: 'error', ...outcome }
      })
    } catch {
      socket.close(CLOSE_CODES.badFrame)
    }
  })

  return {
    revoke(reason?: string) {
      send({
        protocolVersion: PROTOCOL_VERSION,
        kind: 'event',
        event: { type: 'deviceRevoked', ...(reason ? { reason } : {}) }
      })
      socket.close(CLOSE_CODES.revoked, 'revoked')
    },
    sendRaw(plaintext: string) {
      if (ciphers) socket.send(ciphers.sealer.seal(utf8Encode(plaintext)))
    }
  }
}

export function issuePairToken(state: FakeDesktopState) {
  const tokenId = systemRandomBytes(16)
  const pairSecret = systemRandomBytes(32)
  state.pairTokens.set(toBase64Url(tokenId), pairSecret)
  return { tokenId, pairSecret }
}
