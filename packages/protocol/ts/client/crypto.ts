import nacl from 'tweetnacl'
import { MAX_FRAME_BYTES, MAX_HANDSHAKE_FRAME_BYTES, MIN_PROTOCOL_VERSION, PROTOCOL_VERSION } from '../index.ts'
import type {
  AcceptPayload,
  ConnectPayload,
  ErrorCode,
  HandshakeFrame,
  HandshakeMode,
  Hs1,
  Hs2,
  PairPayload
} from '../index.ts'
import { bytesEqual, concatBytes, fromBase64Url, toBase64Url, utf8Decode, utf8Encode, wipe } from './encoding.ts'
import { isRecord } from './envelope.ts'
import { CipherError, HandshakeError } from './errors.ts'

export const LABEL_K1 = 'mcr1/k1'
export const LABEL_K2 = 'mcr1/k2'
export const LABEL_TRANSPORT = 'mcr1/session'
export const TOKEN_ID_BYTES = 16
export const PAIR_SECRET_BYTES = 32
export const LABEL_CODE_TOKEN = 'mcr1/code-token'
export const LABEL_CODE_SECRET = 'mcr1/code-secret'
export const PAIR_CODE_CHARS = 16
// No I, O, 0 or 1, so a code read off another screen is never mistyped; 32 symbols give 80 bits, since the token id
// in hs1 lets anyone who sees it test guesses offline.
export const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const KEY_BYTES = 32
export const TAG_BYTES = 16
export const MAX_PLAINTEXT_BYTES = MAX_FRAME_BYTES - TAG_BYTES

export type RandomBytes = (length: number) => Uint8Array

export type KeyPair = { publicKey: Uint8Array; secretKey: Uint8Array }

export type TransportKeys = { deviceToDesktop: Uint8Array; desktopToDevice: Uint8Array }

type CryptoLike = { getRandomValues: (array: Uint8Array) => Uint8Array }

export function systemRandomBytes(length: number): Uint8Array {
  const crypto = (globalThis as { crypto?: CryptoLike }).crypto
  if (!crypto) throw new Error('no crypto.getRandomValues here; pass randomBytes (expo-crypto on React Native)')
  return crypto.getRandomValues(new Uint8Array(length))
}

export function assertBytes(value: unknown, length: number, name: string): asserts value is Uint8Array {
  if (!(value instanceof Uint8Array) || value.length !== length)
    throw new TypeError(`${name} must be a Uint8Array of ${length} bytes`)
}

export function assertKeyPair(pair: KeyPair, name: string): void {
  assertBytes(pair.publicKey, KEY_BYTES, `${name}.publicKey`)
  assertBytes(pair.secretKey, KEY_BYTES, `${name}.secretKey`)
}

export function checkedRandomBytes(randomBytes: RandomBytes, length: number): Uint8Array {
  const bytes = randomBytes(length)
  assertBytes(bytes, length, `randomBytes(${length})`)
  return bytes
}

export function keyPairFromSecret(secretKey: Uint8Array): KeyPair {
  assertBytes(secretKey, KEY_BYTES, 'secretKey')
  return { publicKey: nacl.scalarMult.base(secretKey), secretKey }
}

export function generateKeyPair(randomBytes: RandomBytes = systemRandomBytes): KeyPair {
  return keyPairFromSecret(checkedRandomBytes(randomBytes, KEY_BYTES))
}

export function sha512(...parts: Array<Uint8Array>): Uint8Array {
  return nacl.hash(concatBytes(...parts))
}

function secretSha512(...parts: Array<Uint8Array>): Uint8Array {
  const material = concatBytes(...parts)
  const digest = nacl.hash(material)
  wipe(material)
  return digest
}

export function kdf(label: string, ...inputs: Array<Uint8Array>): Uint8Array {
  const digest = secretSha512(utf8Encode(label), new Uint8Array([0]), ...inputs)
  const key = digest.slice(0, 32)
  wipe(digest)
  return key
}

export function dh(secretKey: Uint8Array, publicKey: Uint8Array): Uint8Array {
  const shared = nacl.scalarMult(secretKey, publicKey)
  if (shared.every((byte) => byte === 0)) throw new HandshakeError('weakKey', 'non-contributory shared secret')
  return shared
}

export function counterNonce(counter: number): Uint8Array {
  const nonce = new Uint8Array(24)
  const view = new DataView(nonce.buffer)
  view.setUint32(0, Math.floor(counter / 0x1_0000_0000))
  view.setUint32(4, counter >>> 0)
  return nonce
}

function sealWith(key: Uint8Array, counter: number, plaintext: Uint8Array): Uint8Array {
  return nacl.secretbox(plaintext, counterNonce(counter), key)
}

function openWith(key: Uint8Array, counter: number, frame: Uint8Array): Uint8Array | null {
  return nacl.secretbox.open(frame, counterNonce(counter), key)
}

export type Sealer = { readonly counter: number; seal: (plaintext: Uint8Array) => Uint8Array }

export type Opener = { readonly counter: number; open: (frame: Uint8Array) => Uint8Array }

export function createSealer(key: Uint8Array): Sealer {
  let next = 0
  return {
    get counter() {
      return next
    },
    seal(plaintext) {
      if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new CipherError(`frame is larger than ${MAX_FRAME_BYTES} bytes`)
      if (!Number.isSafeInteger(next + 1)) throw new CipherError('frame counter is exhausted')
      return sealWith(key, next++, plaintext)
    }
  }
}

// After one bad frame the opener refuses everything: the counters are out of step and the connection must close.
export function createOpener(key: Uint8Array): Opener {
  let next = 0
  let failed = false
  return {
    get counter() {
      return next
    },
    open(frame) {
      if (failed) throw new CipherError('opener already failed')
      const plaintext = frame.length > MAX_FRAME_BYTES ? null : openWith(key, next, frame)
      if (!plaintext) {
        failed = true
        throw new CipherError('frame did not decrypt at the expected counter')
      }
      next++
      return plaintext
    }
  }
}

export function deviceCiphers(keys: TransportKeys): { sealer: Sealer; opener: Opener } {
  return { sealer: createSealer(keys.deviceToDesktop), opener: createOpener(keys.desktopToDevice) }
}

export function desktopCiphers(keys: TransportKeys): { sealer: Sealer; opener: Opener } {
  return { sealer: createSealer(keys.desktopToDevice), opener: createOpener(keys.deviceToDesktop) }
}

export function deriveK1(dhDeviceEphemeralDesktop: Uint8Array, psk: Uint8Array | null): Uint8Array {
  return psk ? kdf(LABEL_K1, dhDeviceEphemeralDesktop, psk) : kdf(LABEL_K1, dhDeviceEphemeralDesktop)
}

// d and D are the desktop's ephemeral and static keys, c and C the device's.
export type K2Inputs = { dhDC: Uint8Array; dhBigDC: Uint8Array; dhDBigC: Uint8Array; dhBigDBigC: Uint8Array }

export function deriveK2(inputs: K2Inputs, psk: Uint8Array | null, hs1: Uint8Array): Uint8Array {
  const shared = [inputs.dhDC, inputs.dhBigDC, inputs.dhDBigC, inputs.dhBigDBigC]
  return kdf(LABEL_K2, ...shared, ...(psk ? [psk] : []), sha512(hs1))
}

type DhPair = readonly [secretKey: Uint8Array, publicKey: Uint8Array]

function k2FromKeys(
  pairs: { dc: DhPair; bigDC: DhPair; dBigC: DhPair; bigDBigC: DhPair },
  psk: Uint8Array | null,
  hs1: Uint8Array
): Uint8Array {
  let dhDC: Uint8Array | null = null
  let dhBigDC: Uint8Array | null = null
  let dhDBigC: Uint8Array | null = null
  let dhBigDBigC: Uint8Array | null = null
  try {
    dhDC = dh(...pairs.dc)
    dhBigDC = dh(...pairs.bigDC)
    dhDBigC = dh(...pairs.dBigC)
    dhBigDBigC = dh(...pairs.bigDBigC)
    return deriveK2({ dhDC, dhBigDC, dhDBigC, dhBigDBigC }, psk, hs1)
  } finally {
    wipe(dhDC, dhBigDC, dhDBigC, dhBigDBigC)
  }
}

function deriveTransportKeys(k2: Uint8Array, hs1: Uint8Array, hs2: Uint8Array): TransportKeys {
  const digest = secretSha512(utf8Encode(LABEL_TRANSPORT), k2, sha512(hs1, hs2))
  const keys = { deviceToDesktop: digest.slice(0, 32), desktopToDevice: digest.slice(32) }
  wipe(digest)
  return keys
}

function decodeKey(text: string, length = 32): Uint8Array {
  let bytes: Uint8Array
  try {
    bytes = fromBase64Url(text)
  } catch (error) {
    throw new HandshakeError('malformed', String(error))
  }
  if (bytes.length !== length) throw new HandshakeError('malformed', `expected ${length} bytes, got ${bytes.length}`)
  return bytes
}

function decodeBox(text: string): Uint8Array {
  try {
    return fromBase64Url(text)
  } catch (error) {
    throw new HandshakeError('malformed', String(error))
  }
}

function field<T extends 'string' | 'number'>(
  record: Record<string, unknown>,
  name: string,
  type: T
): T extends 'string' ? string : number {
  const value = record[name]
  if (typeof value !== type) throw new HandshakeError('malformed', `${name} must be a ${type}`)
  return value as T extends 'string' ? string : number
}

function optionalField<T extends 'string' | 'number'>(record: Record<string, unknown>, name: string, type: T) {
  return record[name] === undefined ? undefined : field(record, name, type)
}

export function parseHandshakeFrame(raw: string): HandshakeFrame {
  if (utf8Encode(raw).length > MAX_HANDSHAKE_FRAME_BYTES)
    throw new HandshakeError('tooLarge', 'handshake frame too large')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch (error) {
    throw new HandshakeError('malformed', String(error))
  }
  if (!isRecord(value)) throw new HandshakeError('malformed', 'handshake frame must be an object')
  switch (value.kind) {
    case 'hs1': {
      const mode = value.mode
      if (mode !== 'connect' && mode !== 'pair') throw new HandshakeError('malformed', 'unknown handshake mode')
      const tokenId = optionalField(value, 'tokenId', 'string')
      return {
        kind: 'hs1',
        protocolVersion: field(value, 'protocolVersion', 'number'),
        mode,
        ...(tokenId === undefined ? {} : { tokenId }),
        e: field(value, 'e', 'string'),
        box: field(value, 'box', 'string')
      }
    }
    case 'hs2':
      return { kind: 'hs2', e: field(value, 'e', 'string'), box: field(value, 'box', 'string') }
    case 'hsError': {
      const min = optionalField(value, 'min', 'number')
      const max = optionalField(value, 'max', 'number')
      return {
        kind: 'hsError',
        code: field(value, 'code', 'string') as ErrorCode,
        message: field(value, 'message', 'string'),
        ...(min === undefined ? {} : { min }),
        ...(max === undefined ? {} : { max })
      }
    }
    case 'keyRequest':
      return { kind: 'keyRequest', protocolVersion: field(value, 'protocolVersion', 'number') }
    case 'desktopKey':
      return { kind: 'desktopKey', k: field(value, 'k', 'string'), n: field(value, 'n', 'string') }
    default:
      throw new HandshakeError('unexpectedFrame', 'unknown handshake frame kind')
  }
}

export function normalizePairCode(code: string): string | null {
  const cleaned = code.replace(/[\s-]/g, '').toUpperCase()
  const valid = cleaned.length === PAIR_CODE_CHARS && [...cleaned].every((char) => PAIR_CODE_ALPHABET.includes(char))
  return valid ? cleaned : null
}

// The pair token and secret of a desktop pairing code, so a code typed by hand is enough to run pair mode.
export function codeToken(code: string): { tokenId: Uint8Array; pairSecret: Uint8Array } {
  const normalized = normalizePairCode(code)
  if (normalized === null) throw new HandshakeError('malformed', 'not a pairing code')
  const token = kdf(LABEL_CODE_TOKEN, utf8Encode(normalized))
  const tokenId = token.slice(0, TOKEN_ID_BYTES)
  wipe(token)
  return { tokenId, pairSecret: kdf(LABEL_CODE_SECRET, utf8Encode(normalized)) }
}

export function keyRequestFrame(protocolVersion: number = PROTOCOL_VERSION): string {
  const frame: HandshakeFrame = { kind: 'keyRequest', protocolVersion }
  return JSON.stringify(frame)
}

export function parseDesktopKey(raw: string): { publicKey: Uint8Array; machineName: string } {
  const frame = parseHandshakeFrame(raw)
  if (frame.kind === 'hsError') throw new HandshakeError('refused', frame.message, frame)
  if (frame.kind !== 'desktopKey') throw new HandshakeError('unexpectedFrame', 'expected desktopKey')
  return { publicKey: decodeKey(frame.k), machineName: frame.n }
}

function parsePayload(plaintext: Uint8Array): Record<string, unknown> {
  let value: unknown
  try {
    value = JSON.parse(utf8Decode(plaintext))
  } catch (error) {
    throw new HandshakeError('malformed', String(error))
  }
  if (!isRecord(value)) throw new HandshakeError('malformed', 'handshake payload must be an object')
  return value
}

export function hsErrorFrame(code: ErrorCode, message: string, versions?: { min: number; max: number }): string {
  const frame: HandshakeFrame = { kind: 'hsError', code, message, ...versions }
  return JSON.stringify(frame)
}

export function unsupportedVersionFrame(requested: number): string {
  return hsErrorFrame('unsupportedVersion', `protocol version ${requested} is not supported`, {
    min: MIN_PROTOCOL_VERSION,
    max: PROTOCOL_VERSION
  })
}

export function isSupportedVersion(version: number): boolean {
  return version >= MIN_PROTOCOL_VERSION && version <= PROTOCOL_VERSION
}

export type DeviceMode =
  | { kind: 'connect'; deviceId: string }
  | { kind: 'pair'; tokenId: Uint8Array; pairSecret: Uint8Array; deviceName: string; platform: string }

export type DeviceHandshake = {
  hs1: string
  // One use: the secrets it holds are wiped when it returns or throws, or on discard.
  finish: (hs2: string) => { deviceId: string; keys: TransportKeys }
  discard: () => void
}

export type DeviceHandshakeOptions = {
  desktopPublicKey: Uint8Array
  deviceKey: KeyPair
  ephemeral: KeyPair
  mode: DeviceMode
  protocolVersion?: number
}

type DeviceSecrets = { device: Uint8Array; ephemeral: Uint8Array; psk: Uint8Array | null }

// Key order matches the Rust structs so the MCR1 test vectors compare byte for byte.
export function deviceHs1(options: DeviceHandshakeOptions): DeviceHandshake {
  const { desktopPublicKey, mode } = options
  assertBytes(desktopPublicKey, KEY_BYTES, 'desktopPublicKey')
  assertKeyPair(options.deviceKey, 'deviceKey')
  assertKeyPair(options.ephemeral, 'ephemeral')
  if (mode.kind === 'pair') {
    assertBytes(mode.tokenId, TOKEN_ID_BYTES, 'tokenId')
    assertBytes(mode.pairSecret, PAIR_SECRET_BYTES, 'pairSecret')
  }
  const protocolVersion = options.protocolVersion ?? PROTOCOL_VERSION
  const devicePublicKey = options.deviceKey.publicKey.slice()
  const ephemeralPublicKey = options.ephemeral.publicKey.slice()
  let secrets: DeviceSecrets | null = {
    device: options.deviceKey.secretKey.slice(),
    ephemeral: options.ephemeral.secretKey.slice(),
    psk: mode.kind === 'pair' ? mode.pairSecret.slice() : null
  }
  const release = () => {
    if (secrets) wipe(secrets.device, secrets.ephemeral, secrets.psk)
    secrets = null
  }

  let hs1: string
  let hs1Bytes: Uint8Array
  try {
    const devicePk = toBase64Url(devicePublicKey)
    const payload: ConnectPayload | PairPayload =
      mode.kind === 'connect'
        ? { deviceId: mode.deviceId, devicePk }
        : { devicePk, deviceName: mode.deviceName, platform: mode.platform }
    const shared = dh(secrets.ephemeral, desktopPublicKey)
    const k1 = deriveK1(shared, secrets.psk)
    wipe(shared)
    const sealed = sealWith(k1, 0, utf8Encode(JSON.stringify(payload)))
    wipe(k1)
    const handshakeMode: HandshakeMode = mode.kind
    const frame: HandshakeFrame = {
      kind: 'hs1',
      protocolVersion,
      mode: handshakeMode,
      ...(mode.kind === 'pair' ? { tokenId: toBase64Url(mode.tokenId) } : {}),
      e: toBase64Url(ephemeralPublicKey),
      box: toBase64Url(sealed)
    }
    hs1 = JSON.stringify(frame)
    hs1Bytes = utf8Encode(hs1)
    if (hs1Bytes.length > MAX_HANDSHAKE_FRAME_BYTES) throw new HandshakeError('tooLarge', 'hs1 is too large')
  } catch (error) {
    release()
    throw error
  }

  return {
    hs1,
    finish(raw) {
      const held = secrets
      if (!held) throw new HandshakeError('unexpectedFrame', 'the handshake already finished')
      try {
        const reply = parseHandshakeFrame(raw)
        if (reply.kind === 'hsError') throw new HandshakeError('refused', reply.message, reply)
        if (reply.kind !== 'hs2') throw new HandshakeError('unexpectedFrame', 'expected hs2')
        const desktopEphemeral = decodeKey(reply.e)
        const k2 = k2FromKeys(
          {
            dc: [held.ephemeral, desktopEphemeral],
            bigDC: [held.ephemeral, desktopPublicKey],
            dBigC: [held.device, desktopEphemeral],
            bigDBigC: [held.device, desktopPublicKey]
          },
          held.psk,
          hs1Bytes
        )
        try {
          const plaintext = openWith(k2, 0, decodeBox(reply.box))
          if (!plaintext) throw new HandshakeError('rejected', 'hs2 did not decrypt')
          const accepted: AcceptPayload = { deviceId: field(parsePayload(plaintext), 'deviceId', 'string') }
          return { deviceId: accepted.deviceId, keys: deriveTransportKeys(k2, hs1Bytes, utf8Encode(raw)) }
        } finally {
          wipe(k2)
        }
      } finally {
        release()
      }
    },
    discard: release
  }
}

export type ReceivedHs1 = {
  raw: string
  frame: Hs1 & { kind: 'hs1' }
  deviceEphemeral: Uint8Array
  tokenId: Uint8Array | null
}

export function parseHs1(raw: string): ReceivedHs1 {
  const frame = parseHandshakeFrame(raw)
  if (frame.kind !== 'hs1') throw new HandshakeError('unexpectedFrame', 'expected hs1')
  const tokenId = frame.tokenId === undefined ? null : decodeKey(frame.tokenId, TOKEN_ID_BYTES)
  if ((frame.mode === 'pair') !== (tokenId !== null))
    throw new HandshakeError('modeMismatch', 'mode and token disagree')
  return { raw, frame, deviceEphemeral: decodeKey(frame.e), tokenId }
}

export type Hs1Payload = ({ mode: 'connect' } & ConnectPayload) | ({ mode: 'pair' } & PairPayload)

// `storedPublicKey` is null when no device has the payload's id: both failures give the same error.
export type Acceptance = { mode: 'pair'; deviceId: string } | { mode: 'connect'; storedPublicKey: Uint8Array | null }

export type OpenedHs1 = {
  payload: Hs1Payload
  devicePublicKey: Uint8Array
  accept: (desktopKey: KeyPair, ephemeral: KeyPair, acceptance: Acceptance) => { hs2: string; keys: TransportKeys }
}

export function openHs1(received: ReceivedHs1, desktopKey: KeyPair, pairSecret: Uint8Array | null): OpenedHs1 {
  const { frame, deviceEphemeral } = received
  assertKeyPair(desktopKey, 'desktopKey')
  if (pairSecret !== null) assertBytes(pairSecret, PAIR_SECRET_BYTES, 'pairSecret')
  if ((frame.mode === 'pair') !== (pairSecret !== null))
    throw new HandshakeError('modeMismatch', 'mode and secret disagree')
  const shared = dh(desktopKey.secretKey, deviceEphemeral)
  const k1 = deriveK1(shared, pairSecret)
  wipe(shared)
  const plaintext = openWith(k1, 0, decodeBox(frame.box))
  wipe(k1)
  if (!plaintext) throw new HandshakeError('rejected', 'hs1 did not decrypt')
  const record = parsePayload(plaintext)
  const payload: Hs1Payload =
    frame.mode === 'connect'
      ? {
          mode: 'connect',
          deviceId: field(record, 'deviceId', 'string'),
          devicePk: field(record, 'devicePk', 'string')
        }
      : {
          mode: 'pair',
          devicePk: field(record, 'devicePk', 'string'),
          deviceName: field(record, 'deviceName', 'string'),
          platform: field(record, 'platform', 'string')
        }
  const devicePublicKey = decodeKey(payload.devicePk)
  const hs1Bytes = utf8Encode(received.raw)
  let psk = pairSecret?.slice() ?? null
  let accepted = false

  return {
    payload,
    devicePublicKey,
    accept(acceptingKey, ephemeral, acceptance) {
      if (accepted) throw new HandshakeError('unexpectedFrame', 'hs1 was already accepted')
      accepted = true
      try {
        assertKeyPair(acceptingKey, 'desktopKey')
        assertKeyPair(ephemeral, 'ephemeral')
        if (acceptance.mode !== payload.mode) throw new HandshakeError('modeMismatch', 'acceptance and mode disagree')
        let deviceId: string
        if (acceptance.mode === 'pair') deviceId = acceptance.deviceId
        else if (
          payload.mode === 'connect' &&
          acceptance.storedPublicKey !== null &&
          bytesEqual(acceptance.storedPublicKey, devicePublicKey)
        )
          deviceId = payload.deviceId
        else throw new HandshakeError('unknownDevice', 'device is not paired with this desktop')
        const k2 = k2FromKeys(
          {
            dc: [ephemeral.secretKey, deviceEphemeral],
            bigDC: [acceptingKey.secretKey, deviceEphemeral],
            dBigC: [ephemeral.secretKey, devicePublicKey],
            bigDBigC: [acceptingKey.secretKey, devicePublicKey]
          },
          psk,
          hs1Bytes
        )
        try {
          const reply: Hs2 & { kind: 'hs2' } = {
            kind: 'hs2',
            e: toBase64Url(ephemeral.publicKey),
            box: toBase64Url(sealWith(k2, 0, utf8Encode(JSON.stringify({ deviceId } satisfies AcceptPayload))))
          }
          const hs2 = JSON.stringify(reply)
          return { hs2, keys: deriveTransportKeys(k2, hs1Bytes, utf8Encode(hs2)) }
        } finally {
          wipe(k2)
        }
      } finally {
        wipe(psk)
        psk = null
      }
    }
  }
}
