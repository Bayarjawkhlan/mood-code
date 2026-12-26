import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { IssueRow, IssueSourceProblem } from '@mood-code/protocol'

import type { IconName } from '@/components/icon'
import type { Palette } from '@/theme/palette'

export const PROBLEM_LABELS: Record<IssueSourceProblem, MessageDescriptor> = {
  off: msg`It is turned off on the computer. Turn it on in Settings.`,
  cliMissing: msg`The GitHub CLI is not installed on the computer.`,
  signedOut: msg`The computer is signed out. Sign in there first.`,
  failed: msg`It did not answer. Try again in a moment.`
}

export const STATE_LABELS: Record<IssueRow['state'], MessageDescriptor> = {
  open: msg({ message: 'Open', context: 'issue state' }),
  completed: msg({ message: 'Done', context: 'issue state' }),
  notPlanned: msg({ message: 'Not planned', context: 'issue state' })
}

export function stateLook(theme: Palette, state: IssueRow['state']): { icon: IconName; color: string } {
  switch (state) {
    case 'open':
      return { icon: 'issue', color: theme.success }
    case 'completed':
      return { icon: 'checkCircle', color: theme.textSecondary }
    case 'notPlanned':
      return { icon: 'minusCircle', color: theme.textSecondary }
  }
}
