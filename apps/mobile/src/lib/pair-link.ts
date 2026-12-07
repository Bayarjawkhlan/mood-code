import { PROTOCOL_VERSION } from '@mood-code/protocol'
import { decodePairLink, fromBase64Url, PAIR_LINK_PREFIX } from '@mood-code/protocol/client'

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

function bytes(text: string, length: number): Uint8Array | null {
  try {
    const decoded = fromBase64Url(text)
    return decoded.length === length ? decoded : null
  } catch {
    return null
  }
}

export function parsePairLink(raw: string): PairLinkResult {
  if (!raw.trim().startsWith(PAIR_LINK_PREFIX)) return { ok: false, problem: 'notALink' }
  const data = decodePairLink(raw)
  if (!data) return { ok: false, problem: 'malformed' }
  if (!Number.isInteger(data.v) || data.v < 1) return { ok: false, problem: 'malformed' }
  if (data.v > PROTOCOL_VERSION) return { ok: false, problem: 'newerVersion' }
  const hosts = data.a.map((host) => host.trim()).filter((host) => host.length > 0 && host.length < 256)
  const tokenId = bytes(data.t, 16)
  const pairSecret = bytes(data.s, 32)
  if (!bytes(data.k, 32) || hosts.length === 0 || !tokenId || !pairSecret) return { ok: false, problem: 'malformed' }
  if (!Number.isInteger(data.p) || data.p < 1 || data.p > 65535 || !Number.isFinite(data.x))
    return { ok: false, problem: 'malformed' }
  return {
    ok: true,
    link: {
      desktopPublicKey: data.k,
      hosts: hosts.slice(0, 8),
      port: data.p,
      tokenId,
      pairSecret,
      expiresAt: data.x,
      machineName: data.n.slice(0, 80) || 'your computer',
      version: data.v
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
