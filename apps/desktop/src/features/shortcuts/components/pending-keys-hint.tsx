import { Trans } from '@lingui/react/macro'

import type { KeyCombo } from '../types'
import { formatStep, speakCombo } from '../utils'

type PendingKeysHintProps = { combo: KeyCombo }

export const PendingKeysHint = ({ combo }: PendingKeysHintProps) => {
  const spoken = speakCombo(combo)
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-3 left-3 z-[60] rounded-md bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-md ring-1 ring-foreground/10"
    >
      <span aria-hidden>{formatStep(combo)} …</span>
      <span className="sr-only">
        <Trans>{spoken} pressed, waiting for the next key</Trans>
      </span>
    </div>
  )
}
