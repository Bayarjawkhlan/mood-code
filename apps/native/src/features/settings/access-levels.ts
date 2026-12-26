import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { AccessLevel } from '@mood-code/protocol'

export const ACCESS_LEVELS: readonly {
  value: AccessLevel
  label: MessageDescriptor
  description: MessageDescriptor
}[] = [
  { value: 'supervised', label: msg`Supervised`, description: msg`Ask before commands and file changes.` },
  {
    value: 'autoEdits',
    label: msg`Auto-accept edits`,
    description: msg`Auto-approve edits, ask before other actions.`
  },
  {
    value: 'auto',
    label: msg`Auto`,
    description: msg`Supported providers approve routine actions; others still ask.`
  },
  { value: 'full', label: msg`Full access`, description: msg`Allow commands and edits without prompts.` }
]
