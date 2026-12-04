import { Kbd } from '@/components/ui/kbd'

import type { KeyCombo } from '../types'
import { formatCombo, speakCombo } from '../utils'

type ComboKeysProps = { combo: KeyCombo; className?: string }

export const ComboKeys = ({ combo, className }: ComboKeysProps) => (
  <Kbd className={className}>
    <span aria-hidden>{formatCombo(combo)}</span>
    <span className="sr-only">{speakCombo(combo)}</span>
  </Kbd>
)
