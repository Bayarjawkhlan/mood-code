import nacl from 'tweetnacl'

import {
  MAX_FRAME_BYTES,
  MAX_HANDSHAKE_FRAME_BYTES,
  MIN_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
  type AcceptPayload,
  type ConnectPayload,
  type ErrorCode,
  type HandshakeFrame,
  type HandshakeMode,
  type Hs1,
  type Hs2,
  type PairPayload
} from '../index.ts'
import { concatBytes, fromBase64Url, toBase64Url, utf8Decode, utf8Encode } from './encoding.ts'
import { CipherError, HandshakeError } from './errors.ts'

export const LABEL_K1 = 'mcr1/k1'
export const LABEL_K2 = 'mcr1/k2'
export const LABEL_TRANSPORT = 'mcr1/session'
export const TOKEN_ID_BYTES = 16
export const PAIR_SECRET_BYTES = 32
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

export function keyPairFromSecret(secretKey: Uint8Array): KeyPair {
  return { publicKey: nacl.scalarMult.base(secretKey), secretKey }
}

export function generateKeyPair(randomBytes: RandomBytes = systemRandomBytes): KeyPair {
  return keyPairFromSecret(randomBytes(32))
}

export function sha512(...parts: Array<Uint8Array>): Uint8Array {
  return nacl.hash(concatBytes(...parts))
}

export function kdf(label: string, ...inputs: Array<Uint8Array>): Uint8Array {
  return sha512(utf8Encode(label), new Uint8Array([0]), ...inputs).slice(0, 32)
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

export function deriveK2(
  dhEphemerals: Uint8Array,
  dhDesktopStatic: Uint8Array,
  dhDeviceStatic: Uint8Array,
  psk: Uint8Array | null,
  hs1: Uint8Array
): Uint8Array {
  const inputs = psk
    ? [dhEphemerals, dhDesktopStatic, dhDeviceStatic, psk, sha512(hs1)]
    : [dhEphemerals, dhDesktopStatic, dhDeviceStatic, sha512(hs1)]
  return kdf(LABEL_K2, ...inputs)
}

function deriveTransportKeys(k2: Uint8Array, hs1: Uint8Array, hs2: Uint8Array): TransportKeys {
  const digest = sha512(utf8Encode(LABEL_TRANSPORT), k2, sha512(hs1, hs2))
  return { deviceToDesktop: digest.slice(0, 32), desktopToDevice: digest.slice(32) }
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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
    default:
      throw new HandshakeError('unexpectedFrame', 'unknown handshake frame kind')
  }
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
  finish: (hs2: string) => { deviceId: string; keys: TransportKeys }
}

export type DeviceHandshakeOptions = {
  desktopPublicKey: Uint8Array
  deviceKey: KeyPair
  ephemeral: KeyPair
  mode: DeviceMode
  protocolVersion?: number
}

// Key order matches the Rust structs so the MCR1 test vectors compare byte for byte.
export function deviceHs1(options: DeviceHandshakeOptions): DeviceHandshake {
  const { desktopPublicKey, deviceKey, ephemeral, mode } = options
  const protocolVersion = options.protocolVersion ?? PROTOCOL_VERSION
  const devicePk = toBase64Url(deviceKey.publicKey)
  const psk = mode.kind === 'pair' ? mode.pairSecret : null
  const payload: ConnectPayload | PairPayload =
    mode.kind === 'connect'
      ? { deviceId: mode.deviceId, devicePk }
      : { devicePk, deviceName: mode.deviceName, platform: mode.platform }
  const k1 = deriveK1(dh(ephemeral.secretKey, desktopPublicKey), psk)
  const handshakeMode: HandshakeMode = mode.kind
  const frame: HandshakeFrame = {
    kind: 'hs1',
    protocolVersion,
    mode: handshakeMode,
    ...(mode.kind === 'pair' ? { tokenId: toBase64Url(mode.tokenId) } : {}),
    e: toBase64Url(ephemeral.publicKey),
    box: toBase64Url(sealWith(k1, 0, utf8Encode(JSON.stringify(payload))))
  }
  const hs1 = JSON.stringify(frame)
  const hs1Bytes = utf8Encode(hs1)
  if (hs1Bytes.length > MAX_HANDSHAKE_FRAME_BYTES) throw new HandshakeError('tooLarge', 'hs1 is too large')

  return {
    hs1,
    finish(raw) {
      const reply = parseHandshakeFrame(raw)
      if (reply.kind === 'hsError') throw new HandshakeError('refused', reply.message, reply)
      if (reply.kind !== 'hs2') throw new HandshakeError('unexpectedFrame', 'expected hs2')
      const desktopEphemeral = decodeKey(reply.e)
      const k2 = deriveK2(
        dh(ephemeral.secretKey, desktopEphemeral),
        dh(ephemeral.secretKey, desktopPublicKey),
        dh(deviceKey.secretKey, desktopEphemeral),
        psk,
        hs1Bytes
      )
      const plaintext = openWith(k2, 0, decodeBox(reply.box))
      if (!plaintext) throw new HandshakeError('rejected', 'hs2 did not decrypt')
      const accepted: AcceptPayload = { deviceId: field(parsePayload(plaintext), 'deviceId', 'string') }
      return { deviceId: accepted.deviceId, keys: deriveTransportKeys(k2, hs1Bytes, utf8Encode(raw)) }
    }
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

export type OpenedHs1 = {
  payload: Hs1Payload
  // When connecting, the desktop must compare this with the key it stored for the device before accepting.
  devicePublicKey: Uint8Array
  accept: (desktopKey: KeyPair, ephemeral: KeyPair, deviceId: string) => { hs2: string; keys: TransportKeys }
}

export function openHs1(received: ReceivedHs1, desktopKey: KeyPair, pairSecret: Uint8Array | null): OpenedHs1 {
  const { frame, deviceEphemeral } = received
  if ((frame.mode === 'pair') !== (pairSecret !== null))
    throw new HandshakeError('modeMismatch', 'mode and secret disagree')
  const k1 = deriveK1(dh(desktopKey.secretKey, deviceEphemeral), pairSecret)
  const plaintext = openWith(k1, 0, decodeBox(frame.box))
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

  return {
    payload,
    devicePublicKey,
    accept(acceptingKey, ephemeral, deviceId) {
      const k2 = deriveK2(
        dh(ephemeral.secretKey, deviceEphemeral),
        dh(acceptingKey.secretKey, deviceEphemeral),
        dh(ephemeral.secretKey, devicePublicKey),
        pairSecret,
        hs1Bytes
      )
      const accepted: AcceptPayload = { deviceId }
      const reply: Hs2 & { kind: 'hs2' } = {
        kind: 'hs2',
        e: toBase64Url(ephemeral.publicKey),
        box: toBase64Url(sealWith(k2, 0, utf8Encode(JSON.stringify(accepted))))
      }
      const hs2 = JSON.stringify(reply)
      return { hs2, keys: deriveTransportKeys(k2, hs1Bytes, utf8Encode(hs2)) }
    }
  }
}
