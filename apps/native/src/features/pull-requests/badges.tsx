import { View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type {
  CheckState,
  ChecksSummary,
  PullRequestLabel,
  PullRequestState,
  ReviewDecision,
  ReviewState
} from '@mood-code/protocol'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { readableTextOn } from '@/lib/color'
import { RADIUS } from '@/theme/identity'
import type { Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

const STATE_LABELS: Record<PullRequestState, MessageDescriptor> = {
  open: msg({ message: 'Open', context: 'pull request state' }),
  draft: msg`Draft`,
  merged: msg`Merged`,
  closed: msg({ message: 'Closed', context: 'pull request state' })
}

export const CHECK_LABELS: Record<CheckState, MessageDescriptor> = {
  pending: msg`Running`,
  passed: msg`Passed`,
  failed: msg`Failed`,
  skipped: msg`Skipped`,
  neutral: msg`Neutral`,
  cancelled: msg`Cancelled`
}

export const REVIEW_LABELS: Record<ReviewState, MessageDescriptor> = {
  requested: msg`Review requested`,
  approved: msg`Approved`,
  changesRequested: msg`Changes requested`,
  commented: msg`Commented`,
  dismissed: msg`Dismissed`
}

const CHECKS_LABELS: Record<ChecksSummary, MessageDescriptor> = {
  passing: msg`Checks passing`,
  failing: msg`Checks failing`,
  pending: msg`Checks running`
}

const DECISION_LABELS: Record<ReviewDecision, MessageDescriptor> = {
  approved: msg`Approved`,
  changesRequested: msg`Changes requested`,
  required: msg`Review required`
}

export function stateColor(theme: Palette, state: PullRequestState) {
  return { open: theme.success, draft: theme.textSecondary, merged: theme.merged, closed: theme.danger }[state]
}

export function checkLook(theme: Palette, state: CheckState): { icon: IconName; color: string } {
  switch (state) {
    case 'passed':
      return { icon: 'checkCircleFill', color: theme.success }
    case 'failed':
      return { icon: 'xCircleFill', color: theme.danger }
    case 'pending':
      return { icon: 'working', color: theme.warning }
    case 'skipped':
    case 'neutral':
    case 'cancelled':
      return { icon: 'minusCircle', color: theme.textTertiary }
  }
}

export function reviewLook(theme: Palette, state: ReviewState): { icon: IconName; color: string } {
  switch (state) {
    case 'approved':
      return { icon: 'checkCircle', color: theme.success }
    case 'changesRequested':
      return { icon: 'xCircle', color: theme.danger }
    case 'requested':
      return { icon: 'eye', color: theme.warning }
    case 'commented':
      return { icon: 'bubble', color: theme.textSecondary }
    case 'dismissed':
      return { icon: 'minusCircle', color: theme.textTertiary }
  }
}

export function StateBadge({ state }: { state: PullRequestState }) {
  const theme = useTheme()
  const { t } = useLingui()
  const color = stateColor(theme, state)
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 10,
        minHeight: 26,
        borderRadius: RADIUS,
        backgroundColor: color
      }}
    >
      <Icon name={state === 'merged' ? 'merge' : 'pullRequest'} size={13} color={readableTextOn(color)} />
      <Txt variant='caption' weight='semibold' color={readableTextOn(color)}>
        {t(STATE_LABELS[state])}
      </Txt>
    </View>
  )
}

export function ChecksIcon({ checks }: { checks: ChecksSummary }) {
  const theme = useTheme()
  const { t } = useLingui()
  const look = checkLook(theme, { passing: 'passed', failing: 'failed', pending: 'pending' }[checks] as CheckState)
  return (
    <View accessible accessibilityLabel={t(CHECKS_LABELS[checks])}>
      <Icon name={look.icon} size={15} color={look.color} />
    </View>
  )
}

export function ReviewIcon({ review }: { review: ReviewDecision }) {
  const theme = useTheme()
  const { t } = useLingui()
  const look = reviewLook(
    theme,
    { approved: 'approved', changesRequested: 'changesRequested', required: 'requested' }[review] as ReviewState
  )
  return (
    <View accessible accessibilityLabel={t(DECISION_LABELS[review])}>
      <Icon name={look.icon} size={15} color={look.color} />
    </View>
  )
}

export function LabelChip({ label }: { label: PullRequestLabel }) {
  const color = /^[0-9a-f]{6}$/i.test(label.color) ? `#${label.color}` : '#8E8E93'
  return (
    <View
      style={{
        paddingHorizontal: 8,
        minHeight: 20,
        borderRadius: RADIUS,
        justifyContent: 'center',
        backgroundColor: color
      }}
    >
      <Txt variant='caption' weight='medium' color={readableTextOn(color)} numberOfLines={1}>
        {label.name}
      </Txt>
    </View>
  )
}
