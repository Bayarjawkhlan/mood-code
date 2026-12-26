import { memo } from 'react'

import { Pressable, View } from 'react-native'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { IssueRow } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { STATE_LABELS, stateLook } from '@/features/issues/labels'
import { LabelChip } from '@/features/pull-requests/badges'
import { timeAgo } from '@/lib/time'
import { useTheme } from '@/theme/use-theme'

const LABELS_SHOWN = 3

type Props = {
  issue: IssueRow
  now: number
  // Undefined when nothing is being picked.
  picked?: boolean
  onPress: (issue: IssueRow) => void
  onLongPress: (issue: IssueRow) => void
}

export const IssueItem = memo(function IssueItem({ issue, now, picked, onPress, onLongPress }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const { key, title, state, stateName, updatedAt, author, comments, labels, jobId } = issue
  const look = stateLook(theme, state)
  const isPicking = picked !== undefined
  const hasJob = jobId !== null
  const isOff = isPicking && hasJob
  const ago = timeAgo(t, updatedAt, now)
  const said = comments > 0 ? t`${plural(comments, { one: '# comment', other: '# comments' })}` : null
  const facts = [key, stateName, author, ago, said].filter((fact) => fact !== null && fact !== '').join(' · ')
  const spoken = [title, t(STATE_LABELS[state]), facts, ...labels.map(({ name }) => name), hasJob ? t`Has a job` : null]
    .filter(Boolean)
    .join(', ')
  return (
    <Pressable
      onPress={() => onPress(issue)}
      onLongPress={() => onLongPress(issue)}
      disabled={isOff}
      accessibilityRole={isPicking ? 'checkbox' : 'button'}
      accessibilityLabel={spoken}
      accessibilityState={isPicking ? { checked: picked, disabled: isOff } : undefined}
      accessibilityHint={isPicking ? undefined : t`Hold to pick several`}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
    >
      <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 17, paddingVertical: 12 }}>
        <View style={{ width: 22, alignItems: 'center', paddingTop: 2 }}>
          {isPicking && !hasJob ? (
            <Icon
              name={picked ? 'checkCircleFill' : 'circle'}
              size={21}
              color={picked ? theme.tint : theme.textTertiary}
            />
          ) : (
            <Icon name={look.icon} size={16} color={look.color} />
          )}
        </View>
        <View style={{ flex: 1, gap: 4, opacity: isOff ? 0.55 : 1 }}>
          <Txt variant='rowTitle' weight='medium' numberOfLines={3}>
            {title}
          </Txt>
          <Txt variant='caption' tone='secondary' numberOfLines={2}>
            {facts}
          </Txt>
          {labels.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, paddingTop: 2 }}>
              {labels.slice(0, LABELS_SHOWN).map((label) => (
                <LabelChip key={label.name} label={label} />
              ))}
            </View>
          ) : null}
          {hasJob ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name='jobs' size={12} color={theme.textSecondary} />
              <Txt variant='caption' tone='secondary'>
                {t`Has a job`}
              </Txt>
            </View>
          ) : null}
        </View>
      </View>
      <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 51 }} />
    </Pressable>
  )
})
