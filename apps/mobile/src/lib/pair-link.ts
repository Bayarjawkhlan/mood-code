import { PROTOCOL_VERSION } from '@mood-code/protocol'
import { fromBase64Url } from '@mood-code/protocol/client'

export type PairLink = {
  desktopPublicKey: string
  hosts: Array<string>
  port: number
  tokenId: Uint8Array
  pairSecret: Uint8Array
  expiresAt: number
  machineName: string
  version: number
}

export type PairLinkProblem = 'notALink' | 'malformed' | 'newerVersion'

export type PairLinkResult = { ok: true; link: PairLink } | { ok: false; problem: PairLinkProblem }

const PREFIX = 'moodcode://pair#'

function fragmentParams(fragment: string): Map<string, string> {
  const params = new Map<string, string>()
  for (const part of fragment.split('&')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    try {
      params.set(part.slice(0, index), decodeURIComponent(part.slice(index + 1).replaceAll('+', ' ')))
    } catch {
      continue
    }
  }
  return params
}

function bytes(text: string | undefined, length: number): Uint8Array | null {
  if (!text) return null
  try {
    const decoded = fromBase64Url(text)
    return decoded.length === length ? decoded : null
  } catch {
    return null
  }
}

// moodcode://pair#v=1&pk=<key>&h=<host,host>&p=<port>&tid=<token id>&ts=<token secret>&exp=<unix s>&name=<machine>
export function parsePairLink(raw: string): PairLinkResult {
  const text = raw.trim()
  if (!text.startsWith(PREFIX)) return { ok: false, problem: 'notALink' }
  const params = fragmentParams(text.slice(PREFIX.length))
  const version = Number(params.get('v') ?? '1')
  if (!Number.isInteger(version) || version < 1) return { ok: false, problem: 'malformed' }
  if (version > PROTOCOL_VERSION) return { ok: false, problem: 'newerVersion' }
  const publicKey = params.get('pk') ?? ''
  const hosts = (params.get('h') ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter((host) => host.length > 0 && host.length < 256)
  const port = Number(params.get('p'))
  const tokenId = bytes(params.get('tid'), 16)
  const pairSecret = bytes(params.get('ts'), 32)
  const expiresAt = Number(params.get('exp')) * 1000
  if (!bytes(publicKey, 32) || hosts.length === 0 || !tokenId || !pairSecret) return { ok: false, problem: 'malformed' }
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isFinite(expiresAt))
    return { ok: false, problem: 'malformed' }
  return {
    ok: true,
    link: {
      desktopPublicKey: publicKey,
      hosts: hosts.slice(0, 8),
      port,
      tokenId,
      pairSecret,
      expiresAt,
      machineName: (params.get('name') ?? '').slice(0, 80) || 'your computer',
      version
    }
  }
}

export function isTailscaleHost(host: string): boolean {
  const parts = host.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) return host.endsWith('.ts.net')
  const [a = 0, b = 0] = parts
  return a === 100 && b >= 64 && b <= 127
}

export function socketUrl(host: string, port: number): string {
  return host.includes(':') && !host.startsWith('[') ? `ws://[${host}]:${port}` : `ws://${host}:${port}`
}
