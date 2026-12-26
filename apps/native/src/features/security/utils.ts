import type { IdentityAsk } from '@/connection/storage'

const LASTS_MS = 5 * 60_000

export function needsCheck(ask: IdentityAsk, passedAt: number | null, now: number) {
  switch (ask) {
    case 'never':
      return false
    case 'always':
      return true
    case 'fiveMinutes':
      // A pass from the future means the phone's clock was set back, so it no longer counts.
      return passedAt === null || now < passedAt || now - passedAt >= LASTS_MS
  }
}
