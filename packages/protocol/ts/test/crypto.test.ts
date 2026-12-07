import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  CAPABILITY_FILES,
  CAPABILITY_TERMINAL,
  CAPABILITY_THREADS,
  CLOSE_CODES,
  MAX_FRAME_BYTES,
  MAX_HANDSHAKE_FRAME_BYTES,
  MIN_PROTOCOL_VERSION,
  PROTOCOL_VERSION
} from '../index.ts'
import {
  CipherError,
  HandshakeError,
  LABEL_K1,
  LABEL_K2,
  LABEL_TRANSPORT,
  MAX_PLAINTEXT_BYTES,
  PAIR_SECRET_BYTES,
  TAG_BYTES,
  TOKEN_ID_BYTES,
  createOpener,
  createSealer,
  deriveK1,
  deriveK2,
  desktopCiphers,
  deviceCiphers,
  deviceHs1,
  dh,
  fromBase64Url,
  keyPairFromSecret,
  openHs1,
  parseHs1,
  toBase64Url,
  utf8Decode,
  utf8Encode,
  type DeviceMode
} from '../client/index.ts'

type VectorFrame = {
  direction: 'deviceToDesktop' | 'desktopToDevice'
  counter: number
  plaintext: string
  frame: string
}

type VectorCase = {
  name: string
  mode: 'connect' | 'pair'
  protocolVersion: number
  desktopSecret: string
  desktopPublic: string
  deviceSecret: string
  devicePublic: string
  deviceEphemeralSecret: string
  desktopEphemeralSecret: string
  deviceId: string
  tokenId?: string
  pairSecret?: string
  deviceName?: string
  platform?: string
  hs1: string
  hs2: string
  k1: string
  k2: string
  deviceToDesktop: string
  desktopToDevice: string
  frames: Array<VectorFrame>
}

const vectors = JSON.parse(readFileSync(new URL('../../test-vectors/mcr1.json', import.meta.url), 'utf8')) as {
  constants: Record<string, unknown>
  cases: Array<VectorCase>
}

const b = fromBase64Url

function modeFor(vector: VectorCase): DeviceMode {
  if (vector.mode === 'connect') return { kind: 'connect', deviceId: vector.deviceId }
  return {
    kind: 'pair',
    tokenId: b(vector.tokenId ?? ''),
    pairSecret: b(vector.pairSecret ?? ''),
    deviceName: vector.deviceName ?? '',
    platform: vector.platform ?? ''
  }
}

test('TypeScript constants match the Rust ones', () => {
  assert.deepEqual(vectors.constants, {
    protocolVersion: PROTOCOL_VERSION,
    minProtocolVersion: MIN_PROTOCOL_VERSION,
    maxHandshakeFrameBytes: MAX_HANDSHAKE_FRAME_BYTES,
    maxFrameBytes: MAX_FRAME_BYTES,
    maxPlaintextBytes: MAX_PLAINTEXT_BYTES,
    tagBytes: TAG_BYTES,
    tokenIdBytes: TOKEN_ID_BYTES,
    pairSecretBytes: PAIR_SECRET_BYTES,
    labels: { k1: LABEL_K1, k2: LABEL_K2, transport: LABEL_TRANSPORT },
    capabilities: [CAPABILITY_THREADS, CAPABILITY_TERMINAL, CAPABILITY_FILES],
    closeCodes: CLOSE_CODES
  })
})

test('base64url and UTF-8 round trip', () => {
  for (const length of [0, 1, 2, 3, 4, 31, 32, 33]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 250) & 0xff)
    assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes)
    assert.equal(toBase64Url(bytes), Buffer.from(bytes).toString('base64url'))
  }
  const text = 'Pixel 9 — Café 🚀'
  assert.deepEqual(utf8Encode(text), new Uint8Array(Buffer.from(text, 'utf8')))
  assert.equal(utf8Decode(utf8Encode(text)), text)
})

for (const vector of vectors.cases) {
  describe(`MCR1 vector: ${vector.name}`, () => {
    const desktop = keyPairFromSecret(b(vector.desktopSecret))
    const device = keyPairFromSecret(b(vector.deviceSecret))
    const deviceEphemeral = keyPairFromSecret(b(vector.deviceEphemeralSecret))
    const desktopEphemeral = keyPairFromSecret(b(vector.desktopEphemeralSecret))
    const psk = vector.pairSecret ? b(vector.pairSecret) : null

    test('public keys match', () => {
      assert.equal(toBase64Url(desktop.publicKey), vector.desktopPublic)
      assert.equal(toBase64Url(device.publicKey), vector.devicePublic)
    })

    test('device writes the same hs1 and accepts the Rust hs2', () => {
      const handshake = deviceHs1({
        desktopPublicKey: desktop.publicKey,
        deviceKey: device,
        ephemeral: deviceEphemeral,
        mode: modeFor(vector),
        protocolVersion: vector.protocolVersion
      })
      assert.equal(handshake.hs1, vector.hs1)
      const { deviceId, keys } = handshake.finish(vector.hs2)
      assert.equal(deviceId, vector.deviceId)
      assert.equal(toBase64Url(keys.deviceToDesktop), vector.deviceToDesktop)
      assert.equal(toBase64Url(keys.desktopToDevice), vector.desktopToDevice)
    })

    test('intermediate keys match', () => {
      assert.equal(toBase64Url(deriveK1(dh(deviceEphemeral.secretKey, desktop.publicKey), psk)), vector.k1)
      const k2 = deriveK2(
        dh(desktopEphemeral.secretKey, deviceEphemeral.publicKey),
        dh(desktop.secretKey, deviceEphemeral.publicKey),
        dh(desktopEphemeral.secretKey, device.publicKey),
        psk,
        utf8Encode(vector.hs1)
      )
      assert.equal(toBase64Url(k2), vector.k2)
    })

    test('desktop opens the Rust hs1 and writes the same hs2', () => {
      const opened = openHs1(parseHs1(vector.hs1), desktop, psk)
      assert.equal(opened.payload.mode, vector.mode)
      assert.deepEqual(opened.devicePublicKey, device.publicKey)
      if (opened.payload.mode === 'pair') assert.equal(opened.payload.deviceName, vector.deviceName)
      const { hs2, keys } = opened.accept(desktop, desktopEphemeral, vector.deviceId)
      assert.equal(hs2, vector.hs2)
      assert.equal(toBase64Url(keys.deviceToDesktop), vector.deviceToDesktop)
    })

    test('transport frames match in both directions', () => {
      const keys = { deviceToDesktop: b(vector.deviceToDesktop), desktopToDevice: b(vector.desktopToDevice) }
      const device = deviceCiphers(keys)
      const desktop = desktopCiphers(keys)
      for (const frame of vector.frames) {
        const [sealer, opener] =
          frame.direction === 'deviceToDesktop' ? [device.sealer, desktop.opener] : [desktop.sealer, device.opener]
        assert.equal(sealer.counter, frame.counter)
        assert.equal(toBase64Url(sealer.seal(utf8Encode(frame.plaintext))), frame.frame)
        assert.equal(utf8Decode(opener.open(b(frame.frame))), frame.plaintext)
      }
    })
  })
}

describe('cipher state', () => {
  const key = new Uint8Array(32).fill(7)

  test('tampered, replayed and reordered frames are refused', () => {
    const sealer = createSealer(key)
    const first = sealer.seal(utf8Encode('first'))
    const second = sealer.seal(utf8Encode('second'))

    const tampered = createOpener(key)
    const altered = first.slice()
    altered[altered.length - 1] = (altered[altered.length - 1] ?? 0) ^ 1
    assert.throws(() => tampered.open(altered), CipherError)

    const replayed = createOpener(key)
    replayed.open(first)
    assert.throws(() => replayed.open(first), CipherError)

    const reordered = createOpener(key)
    assert.throws(() => reordered.open(second), CipherError)
    assert.throws(() => reordered.open(first), CipherError)
  })

  test('size limits hold', () => {
    assert.throws(() => createSealer(key).seal(new Uint8Array(MAX_PLAINTEXT_BYTES + 1)), CipherError)
    assert.throws(() => createOpener(key).open(new Uint8Array(MAX_FRAME_BYTES + 1)), CipherError)
  })
})

test('a changed protocolVersion in hs1 breaks the keys', () => {
  const vector = vectors.cases.find((entry) => entry.mode === 'connect')
  assert.ok(vector)
  const desktop = keyPairFromSecret(b(vector.desktopSecret))
  const handshake = deviceHs1({
    desktopPublicKey: desktop.publicKey,
    deviceKey: keyPairFromSecret(b(vector.deviceSecret)),
    ephemeral: keyPairFromSecret(b(vector.deviceEphemeralSecret)),
    mode: modeFor(vector)
  })
  const altered = handshake.hs1.replace('"protocolVersion":1', '"protocolVersion":2')
  assert.notEqual(altered, handshake.hs1)
  const { hs2 } = openHs1(parseHs1(altered), desktop, null).accept(
    desktop,
    keyPairFromSecret(b(vector.desktopEphemeralSecret)),
    vector.deviceId
  )
  assert.throws(
    () => handshake.finish(hs2),
    (error) => error instanceof HandshakeError && error.failure === 'rejected'
  )
})
