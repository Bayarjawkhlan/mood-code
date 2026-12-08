import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import {
  CipherError,
  HandshakeError,
  LABEL_CODE_SECRET,
  LABEL_CODE_TOKEN,
  LABEL_K1,
  LABEL_K2,
  LABEL_TRANSPORT,
  MAX_PLAINTEXT_BYTES,
  PAIR_CODE_ALPHABET,
  PAIR_CODE_CHARS,
  PAIR_SECRET_BYTES,
  TAG_BYTES,
  TOKEN_ID_BYTES,
  checkedRandomBytes,
  codeToken,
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
  keyRequestFrame,
  normalizePairCode,
  openHs1,
  parseDesktopKey,
  parseHandshakeFrame,
  parseHs1,
  toBase64Url,
  utf8Decode,
  utf8Encode
} from '../client/index.ts'
import type { Acceptance, DeviceMode } from '../client/index.ts'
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
  smallOrderPoints: Array<string>
  base64url: { valid: Array<{ text: string; hex: string }>; invalid: Array<string> }
  pairCodes: {
    alphabet: string
    length: number
    labels: { token: string; secret: string }
    derived: Array<{ code: string; tokenId: string; pairSecret: string }>
    invalid: Array<string>
    keyRequest: string
    desktopKey: string
  }
}

const b = fromBase64Url

function acceptanceFor(vector: VectorCase): Acceptance {
  return vector.mode === 'pair'
    ? { mode: 'pair', deviceId: vector.deviceId }
    : { mode: 'connect', storedPublicKey: b(vector.devicePublic) }
}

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
        {
          dhDC: dh(desktopEphemeral.secretKey, deviceEphemeral.publicKey),
          dhBigDC: dh(desktop.secretKey, deviceEphemeral.publicKey),
          dhDBigC: dh(desktopEphemeral.secretKey, device.publicKey),
          dhBigDBigC: dh(desktop.secretKey, device.publicKey)
        },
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
      const { hs2, keys } = opened.accept(desktop, desktopEphemeral, acceptanceFor(vector))
      assert.equal(hs2, vector.hs2)
      assert.equal(toBase64Url(keys.deviceToDesktop), vector.deviceToDesktop)
    })

    test('transport frames match in both directions', () => {
      const keys = { deviceToDesktop: b(vector.deviceToDesktop), desktopToDevice: b(vector.desktopToDevice) }
      const deviceSide = deviceCiphers(keys)
      const desktopSide = desktopCiphers(keys)
      for (const frame of vector.frames) {
        const [sealer, opener] =
          frame.direction === 'deviceToDesktop'
            ? [deviceSide.sealer, desktopSide.opener]
            : [desktopSide.sealer, deviceSide.opener]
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
    acceptanceFor(vector)
  )
  assert.throws(
    () => handshake.finish(hs2),
    (error) => error instanceof HandshakeError && error.failure === 'rejected'
  )
})

const isFailure = (failure: HandshakeError['failure']) => (error: unknown) =>
  error instanceof HandshakeError && error.failure === failure

const connectVector = vectors.cases.find((entry) => entry.mode === 'connect')
const pairVector = vectors.cases.find((entry) => entry.mode === 'pair')
assert.ok(connectVector && pairVector)

test('base64url decoding is canonical, as in Rust', () => {
  assert.ok(vectors.base64url.invalid.length >= 10)
  for (const { text, hex } of vectors.base64url.valid) {
    assert.equal(Buffer.from(fromBase64Url(text)).toString('hex'), hex)
    assert.equal(toBase64Url(fromBase64Url(text)), text)
  }
  for (const text of vectors.base64url.invalid) assert.throws(() => fromBase64Url(text), Error, JSON.stringify(text))
})

describe('small-order points', () => {
  const points = vectors.smallOrderPoints.map((point) => b(point))
  const desktop = keyPairFromSecret(b(pairVector.desktopSecret))
  const device = keyPairFromSecret(b(pairVector.deviceSecret))
  const ephemeral = () => keyPairFromSecret(b(pairVector.deviceEphemeralSecret))
  const mode = modeFor(pairVector)
  const psk = b(pairVector.pairSecret ?? '')

  test('every listed point is refused by dh', () => {
    assert.equal(points.length, 14)
    for (const point of points) assert.throws(() => dh(device.secretKey, point), isFailure('weakKey'))
  })

  test('every handshake slot refuses them', () => {
    for (const point of points) {
      assert.throws(
        () => deviceHs1({ desktopPublicKey: point, deviceKey: device, ephemeral: ephemeral(), mode }),
        isFailure('weakKey')
      )

      const handshake = deviceHs1({
        desktopPublicKey: desktop.publicKey,
        deviceKey: device,
        ephemeral: ephemeral(),
        mode
      })
      const frame = JSON.parse(handshake.hs1) as Record<string, unknown>
      const altered = JSON.stringify({ ...frame, e: toBase64Url(point) })
      assert.throws(() => openHs1(parseHs1(altered), desktop, psk), isFailure('weakKey'))

      const hs2 = JSON.stringify({ kind: 'hs2', e: toBase64Url(point), box: toBase64Url(new Uint8Array(40)) })
      assert.throws(() => handshake.finish(hs2), isFailure('weakKey'))

      const claimed = deviceHs1({
        desktopPublicKey: desktop.publicKey,
        deviceKey: { publicKey: point, secretKey: device.secretKey },
        ephemeral: ephemeral(),
        mode
      })
      const opened = openHs1(parseHs1(claimed.hs1), desktop, psk)
      assert.throws(
        () =>
          opened.accept(desktop, keyPairFromSecret(b(pairVector.desktopEphemeralSecret)), acceptanceFor(pairVector)),
        isFailure('weakKey')
      )
    }
  })
})

describe('accept checks identity inside', () => {
  const desktop = keyPairFromSecret(b(connectVector.desktopSecret))
  const desktopEphemeral = () => keyPairFromSecret(b(connectVector.desktopEphemeralSecret))
  const opened = () => openHs1(parseHs1(connectVector.hs1), desktop, null)

  test('an unknown device and a wrong key give the same error', () => {
    const errors = [null, keyPairFromSecret(new Uint8Array(32).fill(9)).publicKey].map((storedPublicKey) => {
      try {
        opened().accept(desktop, desktopEphemeral(), { mode: 'connect', storedPublicKey })
      } catch (error) {
        return error
      }
      assert.fail('accept should throw')
    })
    for (const error of errors) assert.ok(isFailure('unknownDevice')(error))
    assert.equal(String(errors[0]), String(errors[1]))
  })

  test('the acceptance must match the mode', () => {
    assert.throws(
      () => opened().accept(desktop, desktopEphemeral(), { mode: 'pair', deviceId: 'dev-9' }),
      isFailure('modeMismatch')
    )
  })

  test('accept works once', () => {
    const once = opened()
    once.accept(desktop, desktopEphemeral(), acceptanceFor(connectVector))
    assert.throws(
      () => once.accept(desktop, desktopEphemeral(), acceptanceFor(connectVector)),
      isFailure('unexpectedFrame')
    )
  })
})

describe('input checks', () => {
  const desktop = keyPairFromSecret(b(pairVector.desktopSecret))
  const device = keyPairFromSecret(b(pairVector.deviceSecret))
  const ephemeral = keyPairFromSecret(b(pairVector.deviceEphemeralSecret))
  const pair = modeFor(pairVector)
  const start = (overrides: Partial<Parameters<typeof deviceHs1>[0]>) => () =>
    deviceHs1({ desktopPublicKey: desktop.publicKey, deviceKey: device, ephemeral, mode: pair, ...overrides })

  test('key, token and secret lengths are enforced', () => {
    assert.throws(start({ desktopPublicKey: new Uint8Array(31) }), TypeError)
    assert.throws(start({ deviceKey: { publicKey: device.publicKey, secretKey: new Uint8Array(33) } }), TypeError)
    assert.throws(start({ ephemeral: { publicKey: new Uint8Array(0), secretKey: ephemeral.secretKey } }), TypeError)
    if (pair.kind !== 'pair') assert.fail('expected a pair vector')
    assert.throws(start({ mode: { ...pair, tokenId: new Uint8Array(15) } }), TypeError)
    assert.throws(start({ mode: { ...pair, pairSecret: new Uint8Array(31) } }), TypeError)
    assert.throws(() => openHs1(parseHs1(pairVector.hs1), desktop, new Uint8Array(16)), TypeError)
    assert.throws(() => keyPairFromSecret(new Uint8Array(31)), TypeError)
  })

  test('randomBytes must return exactly the bytes asked for', () => {
    assert.throws(() => checkedRandomBytes(() => new Uint8Array(15), 16), TypeError)
    assert.throws(() => checkedRandomBytes(() => Array(16).fill(0) as unknown as Uint8Array, 16), TypeError)
    assert.equal(checkedRandomBytes((length) => new Uint8Array(length), 16).length, 16)
  })

  test('finish works once and leaves the caller keys alone', () => {
    const secretCopy = device.secretKey.slice()
    const handshake = start({})()
    handshake.finish(pairVector.hs2)
    assert.throws(() => handshake.finish(pairVector.hs2), isFailure('unexpectedFrame'))
    assert.deepEqual(device.secretKey, secretCopy)
  })

  test('a discarded handshake cannot finish', () => {
    const handshake = start({})()
    handshake.discard()
    assert.throws(() => handshake.finish(pairVector.hs2), isFailure('unexpectedFrame'))
  })
})

describe('desktop pairing codes', () => {
  const codes = vectors.pairCodes

  test('the alphabet, length and labels match Rust', () => {
    assert.equal(codes.alphabet, PAIR_CODE_ALPHABET)
    assert.equal(codes.length, PAIR_CODE_CHARS)
    assert.equal(codes.labels.token, LABEL_CODE_TOKEN)
    assert.equal(codes.labels.secret, LABEL_CODE_SECRET)
  })

  test('a code derives the same token id and pair secret as Rust', () => {
    for (const { code, tokenId, pairSecret } of codes.derived) {
      const derived = codeToken(code)
      assert.equal(toBase64Url(derived.tokenId), tokenId, code)
      assert.equal(toBase64Url(derived.pairSecret), pairSecret, code)
    }
  })

  test('codes Rust refuses are refused', () => {
    for (const code of codes.invalid) {
      assert.equal(normalizePairCode(code), null, code)
      assert.throws(() => codeToken(code), isFailure('malformed'))
    }
    assert.equal(normalizePairCode(' wxyz-2345-abcd-efgh '), 'WXYZ2345ABCDEFGH')
  })

  test('the key request and the desktop key frames match Rust byte for byte', () => {
    assert.equal(keyRequestFrame(PROTOCOL_VERSION), codes.keyRequest)
    assert.deepEqual(parseHandshakeFrame(codes.keyRequest), { kind: 'keyRequest', protocolVersion: PROTOCOL_VERSION })
    const desktop = vectors.cases[0]
    if (!desktop) assert.fail('expected a vector case')
    const { publicKey, machineName } = parseDesktopKey(codes.desktopKey)
    assert.equal(toBase64Url(publicKey), desktop.desktopPublic)
    assert.equal(machineName, 'Studio')
    assert.throws(() => parseDesktopKey(codes.keyRequest), isFailure('unexpectedFrame'))
    assert.throws(
      () => parseDesktopKey('{"kind":"hsError","code":"notFound","message":"no code"}'),
      isFailure('refused')
    )
  })
})
