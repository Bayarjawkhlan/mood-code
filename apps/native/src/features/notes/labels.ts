import { msg } from '@lingui/core/macro'
import type { ReviewNoteInput } from '@mood-code/protocol'

import type { Translate } from '@/locales/i18n'

export function linesLabel(t: Translate, { side, from, to }: Pick<ReviewNoteInput, 'side' | 'from' | 'to'>) {
  if (side === 'old') return from === to ? t(msg`Old line ${from}`) : t(msg`Old lines ${from}–${to}`)
  return from === to ? t(msg`Line ${from}`) : t(msg`Lines ${from}–${to}`)
}
