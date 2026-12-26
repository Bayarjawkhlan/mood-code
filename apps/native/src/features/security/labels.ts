import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

import type { IdentityAsk } from '@/connection/storage'

export const ASK_LABELS: Record<IdentityAsk, MessageDescriptor> = {
  always: msg`Every time`,
  fiveMinutes: msg`After 5 minutes`,
  never: msg`Never`
}
