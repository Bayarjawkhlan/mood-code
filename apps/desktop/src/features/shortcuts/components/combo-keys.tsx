import { useLingui } from '@lingui/react'

import { Kbd } from '@/components/ui/kbd'

import type { KeyBinding } from '../types'
import { formatStep, speakCombo, stepsOf } from '../utils'

type ComboKeysProps = { combo: KeyBinding; className?: string }

export const ComboKeys = ({ combo, className }: ComboKeysProps) => {
  useLingui()
  const steps = stepsOf(combo)
  if (steps.length === 1) {
    return (
      <Kbd className={className}>
        <span aria-hidden>{formatStep(steps[0])}</span>
        <span className="sr-only">{speakCombo(combo)}</span>
      </Kbd>
    )
  }
  return (
    <span className="inline-flex items-center gap-1">
      {steps.map((step, index) => (
        <Kbd key={index} aria-hidden className={className}>
          {formatStep(step)}
        </Kbd>
      ))}
      <span className="sr-only">{speakCombo(combo)}</span>
    </span>
  )
}
