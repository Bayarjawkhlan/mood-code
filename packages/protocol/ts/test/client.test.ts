import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  ConnectionClosedError,
  HandshakeError,
  RequestError,
  connect,
  generateKeyPair,
  openSecureChannel
} from '../client/index.ts'
import type { KeyPair } from '../client/index.ts'
import { CLOSE_CODES, PROTOCOL_VERSION } from '../index.ts'
import type { Event } from '../index.ts'
import { fakeDesktopState, issuePairToken, serveFakeDesktop } from './support/fake-desktop.ts'
import type { FakeDesktopState } from './support/fake-desktop.ts'
import { memorySocketPair } from './support/memory-socket.ts'

const appInfo = { appVersion: '0.1.0', platform: 'node' }

function startDesktop(state: FakeDesktopState, events: Array<Event> = []) {
  const { device, desktop } = memorySocketPair()
  const server = serveFakeDesktop(desktop, state, events)
  return { device, desktop, server }
}

async function pairOn(state: FakeDesktopState) {
  const started = startDesktop(state)
  const { tokenId, pairSecret } = issuePairToken(state)
  const { client } = await connect(started.device, {
    ...appInfo,
    desktopPublicKey: state.key.publicKey,
    deviceKey: generateKeyPair(),
    mode: { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' }
  })
  return { ...started, client }
}

async function pairDevice(state: FakeDesktopState, deviceKey: KeyPair) {
  const { tokenId, pairSecret } = issuePairToken(state)
  const { device } = startDesktop(state)
  return connect(device, {
    ...appInfo,
    desktopPublicKey: state.key.publicKey,
    deviceKey,
    mode: { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' }
  })
}

describe('client against a fake desktop', () => {
  test('pairs, says hello and gets typed replies', async () => {
    const state = fakeDesktopState()
    const { client, hello } = await pairDevice(state, generateKeyPair())
    assert.equal(client.deviceId, 'dev-1')
    assert.equal(hello.type, 'hello')
    assert.equal(hello.machineName, 'Test Mac')
    assert.equal(hello.protocolVersion, PROTOCOL_VERSION)

    const { projects } = await client.request({ type: 'listProjects' })
    assert.equal(projects[0]?.name, 'Mood Code')
    client.close()
  })

  test('reconnects with the paired key and receives events', async () => {
    const state = fakeDesktopState()
    const deviceKey = generateKeyPair()
    const paired = await pairDevice(state, deviceKey)
    paired.client.close()

    const event: Event = { type: 'chatItemStreaming', threadId: 'thr-1', itemId: 'item-8', append: ' more' }
    const { device } = startDesktop(state, [event])
    const { client } = await connect(device, {
      ...appInfo,
      desktopPublicKey: state.key.publicKey,
      deviceKey,
      mode: { kind: 'connect', deviceId: paired.client.deviceId }
    })
    const received = new Promise((resolve) => client.on('chatItemStreaming', resolve))
    await client.request({ type: 'watchThread', threadId: 'thr-1' })
    assert.deepEqual(await received, event)
    client.close()
  })

  test('a wrong device key is refused on connect', async () => {
    const state = fakeDesktopState()
    const paired = await pairDevice(state, generateKeyPair())
    paired.client.close()

    const { device } = startDesktop(state)
    await assert.rejects(
      connect(device, {
        ...appInfo,
        desktopPublicKey: state.key.publicKey,
        deviceKey: generateKeyPair(),
        mode: { kind: 'connect', deviceId: paired.client.deviceId }
      }),
      (error) => error instanceof HandshakeError && error.failure === 'refused' && error.refusal?.code === 'notFound'
    )
  })

  test('a pairing token works once', async () => {
    const state = fakeDesktopState()
    const { tokenId, pairSecret } = issuePairToken(state)
    const mode = { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' } as const
    const first = startDesktop(state)
    const { client } = await connect(first.device, {
      ...appInfo,
      desktopPublicKey: state.key.publicKey,
      deviceKey: generateKeyPair(),
      mode
    })
    client.close()
    const second = startDesktop(state)
    await assert.rejects(
      connect(second.device, { ...appInfo, desktopPublicKey: state.key.publicKey, deviceKey: generateKeyPair(), mode }),
      HandshakeError
    )
  })

  test('the wrong desktop key never completes the handshake', async () => {
    const state = fakeDesktopState()
    const { tokenId, pairSecret } = issuePairToken(state)
    const { device } = startDesktop(state)
    await assert.rejects(
      connect(device, {
        ...appInfo,
        desktopPublicKey: generateKeyPair().publicKey,
        deviceKey: generateKeyPair(),
        mode: { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' }
      }),
      (error) => error instanceof ConnectionClosedError && error.code === CLOSE_CODES.badFrame
    )
  })

  test('an unsupported protocol version is refused with the supported range', async () => {
    const state = fakeDesktopState()
    const { tokenId, pairSecret } = issuePairToken(state)
    const { device } = startDesktop(state)
    await assert.rejects(
      openSecureChannel(device, {
        desktopPublicKey: state.key.publicKey,
        deviceKey: generateKeyPair(),
        protocolVersion: 99,
        mode: { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' }
      }),
      (error) =>
        error instanceof HandshakeError &&
        error.refusal?.code === 'unsupportedVersion' &&
        error.refusal.min === 1 &&
        error.refusal.max === PROTOCOL_VERSION
    )
  })

  test('error replies, timeouts and closing reject requests', async () => {
    const state = fakeDesktopState()
    const { client } = await pairDevice(state, generateKeyPair())

    await assert.rejects(
      client.request({ type: 'getThread', threadId: 'missing' }),
      (error) => error instanceof RequestError && error.code === 'notFound'
    )
    await assert.rejects(
      client.request({ type: 'interrupt', threadId: 'thr-1' }, { timeoutMs: 20 }),
      (error) => error instanceof RequestError && error.code === 'timeout'
    )

    const pending = client.request({ type: 'interrupt', threadId: 'thr-1' })
    const closed = new Promise((resolve) => client.onClose((code) => resolve(code)))
    client.close(1000, 'bye')
    await assert.rejects(pending, ConnectionClosedError)
    assert.equal(await closed, 1000)
    await assert.rejects(client.request({ type: 'ping' }), ConnectionClosedError)
  })

  test('a tampered frame from the desktop closes the connection with 4400', async () => {
    const state = fakeDesktopState()
    const { device, desktop } = startDesktop(state)
    const { tokenId, pairSecret } = issuePairToken(state)
    const { client } = await connect(device, {
      ...appInfo,
      desktopPublicKey: state.key.publicKey,
      deviceKey: generateKeyPair(),
      mode: { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' }
    })
    const closed = new Promise((resolve) => client.onClose((code) => resolve(code)))
    desktop.send(new Uint8Array(40).fill(1))
    assert.equal(await closed, CLOSE_CODES.badFrame)
  })

  test('a replayed frame from the phone makes the desktop close the connection', async () => {
    const state = fakeDesktopState()
    const { device, desktop } = startDesktop(state)
    let last: Uint8Array | null = null
    desktop.tap((frame) => {
      if (typeof frame === 'string') return frame
      const replay = last
      last = frame
      return replay ?? frame
    })
    const { tokenId, pairSecret } = issuePairToken(state)
    const { client } = await connect(device, {
      ...appInfo,
      desktopPublicKey: state.key.publicKey,
      deviceKey: generateKeyPair(),
      mode: { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' }
    })
    await assert.rejects(
      client.request({ type: 'ping' }),
      (error) => error instanceof ConnectionClosedError && error.code === CLOSE_CODES.badFrame
    )
  })

  test('the desktop says it revoked the phone, encrypted, before closing with 4403', async () => {
    const { client, server } = await pairOn(fakeDesktopState())
    const events: Array<Event> = []
    client.onEvent((event) => events.push(event))
    const closed = new Promise((resolve) => client.onClose((code) => resolve(code)))
    server.revoke('Removed on the desktop')
    assert.equal(await closed, CLOSE_CODES.revoked)
    assert.deepEqual(events, [{ type: 'deviceRevoked', reason: 'Removed on the desktop' }])
  })

  test('a malformed envelope closes the connection with a clear reason', async () => {
    for (const plaintext of [
      'not json',
      '[]',
      '{"protocolVersion":1,"kind":"shout"}',
      '{"protocolVersion":1,"kind":"event","event":{"threadId":"t"}}',
      '{"protocolVersion":1,"kind":"reply","id":"r","outcome":{"status":"error","error":{"code":"x"}}}'
    ]) {
      const { client, server } = await pairOn(fakeDesktopState())
      const closed = new Promise<[number, string]>((resolve) =>
        client.onClose((code, reason) => resolve([code, reason]))
      )
      server.sendRaw(plaintext)
      const [code, reason] = await closed
      assert.equal(code, CLOSE_CODES.badFrame)
      assert.match(reason, /^malformed envelope: /)
    }
  })

  test('a throwing event listener closes the connection instead of escaping the socket listener', async () => {
    const { client, server } = await pairOn(fakeDesktopState())
    client.onEvent(() => {
      throw new Error('listener broke')
    })
    const closed = new Promise<[number, string]>((resolve) => client.onClose((code, reason) => resolve([code, reason])))
    server.sendRaw(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        kind: 'event',
        event: { type: 'desktopStatus', ready: true }
      })
    )
    assert.deepEqual(await closed, [CLOSE_CODES.badFrame, 'listener broke'])
  })

  test('a short randomBytes fails the handshake', async () => {
    const state = fakeDesktopState()
    const { tokenId, pairSecret } = issuePairToken(state)
    const { device } = startDesktop(state)
    await assert.rejects(
      openSecureChannel(device, {
        desktopPublicKey: state.key.publicKey,
        deviceKey: generateKeyPair(),
        randomBytes: (length) => new Uint8Array(length - 1),
        mode: { kind: 'pair', tokenId, pairSecret, deviceName: 'Test phone', platform: 'node' }
      }),
      TypeError
    )
  })
})
