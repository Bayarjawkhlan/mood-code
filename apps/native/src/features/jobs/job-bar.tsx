import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobCard, JobDetail } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { JobAsked } from '@/features/jobs/asked'
import { COLUMN_LABELS, groupLabel, jobRing } from '@/features/jobs/labels'
import { openJob } from '@/lib/open-thread'
import { useTheme } from '@/theme/use-theme'

const MAX_SCALE = 1.4

type Props = { card: JobCard; detail: JobDetail | undefined; top: number; onHeight: (height: number) => void }

export function JobBar({ card, detail, top, onHeight }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const { id, title, reason, note, column, group, wave } = card
  const state = reason?.text ?? note ?? (group === null ? t(COLUMN_LABELS[column]) : groupLabel(t, group, wave ?? 0))
  return (
    <Pressable
      onPress={() => openJob(id)}
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      accessibilityRole='button'
      accessibilityLabel={t`Job: ${title}, ${state}`}
      accessibilityHint={t`Opens the job`}
      style={({ pressed }) => ({
        position: 'absolute',
        top,
        left: 0,
        right: 0,
        zIndex: 9,
        minHeight: 44,
        paddingHorizontal: 17,
        paddingVertical: 7,
        gap: 5,
        justifyContent: 'center',
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup,
        borderBottomWidth: 0.5,
        borderBottomColor: theme.separator
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        <StatusRing state={jobRing(card)} size={13} decorative />
        <Txt variant='small' weight='medium' maxFontSizeMultiplier={MAX_SCALE}>
          {t({ message: 'Job', context: 'jobs' })}
        </Txt>
        <Txt
          variant='small'
          color={reason?.warn ? theme.warn : theme.textSecondary}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_SCALE}
          style={{ flex: 1 }}
        >
          {state}
        </Txt>
        <Icon name='chevronRight' size={12} color={theme.chevron} weight='semibold' />
      </View>
      {detail ? <JobAsked askedBy={detail.askedBy} textBy={detail.textBy} /> : null}
    </Pressable>
  )
}
