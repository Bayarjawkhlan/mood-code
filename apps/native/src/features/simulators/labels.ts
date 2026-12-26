import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { SimulatorInput, SimulatorKind, SimulatorState } from '@mood-code/protocol'

import type { IconName } from '@/components/icon'

export const STATE_LABELS: Record<SimulatorState, MessageDescriptor> = {
  shutdown: msg`Off`,
  booting: msg`Starting…`,
  booted: msg`Running`,
  shuttingDown: msg`Shutting down…`,
  unknown: msg`State unknown`
}

export const KIND_ICONS: Record<SimulatorKind, IconName> = {
  phone: 'simulator',
  tablet: 'tablet',
  watch: 'watch',
  tv: 'tv',
  headset: 'headset'
}

export function inputLabel(input: SimulatorInput): MessageDescriptor {
  switch (input.type) {
    case 'tap':
      return msg`Tap is on its way`
    case 'swipe':
      return msg`Swipe is on its way`
    case 'text':
      return msg`Text is on its way`
    case 'openUrl':
      return msg`Link is on its way`
    case 'key':
      switch (input.key) {
        case 'home':
          return msg`Home is on its way`
        case 'back':
          return msg`Back is on its way`
        case 'enter':
          return msg`Return is on its way`
        case 'lock':
          return msg`Lock is on its way`
        case 'unlock':
          return msg`Unlock is on its way`
      }
  }
}
