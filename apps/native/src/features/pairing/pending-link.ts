import { msg } from '@lingui/core/macro'

import { type PairLink, type PairLinkResult, parsePairLink } from '@/lib/pair-link'
import type { Translate } from '@/locales/i18n'

// The link carries a single-use secret, so it is handed to the pair screen in memory rather than in a route param.
let pending: PairLink | null = null

export function stagePairLink(raw: string): PairLinkResult {
  const result = parsePairLink(raw)
  if (result.ok) pending = result.link
  return result
}

export function takePairLink(): PairLink | null {
  const link = pending
  pending = null
  return link
}

export function linkProblemMessage(t: Translate, problem: Exclude<PairLinkResult, { ok: true }>['problem']) {
  switch (problem) {
    case 'notALink':
      return t(msg`That is not a Mood Code pairing link. On the computer, open Settings → Devices → Pair a phone.`)
    case 'malformed':
      return t(msg`The pairing link is incomplete. Copy it again from the desktop, or scan the QR code.`)
    case 'newerVersion':
      return t(msg`This link comes from a newer Mood Code. Update the app on your phone.`)
  }
}
