import { View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { JobStageState, JobStageView } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { stageNow } from '@/features/jobs/board'
import type { Palette } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

const STATE_LABELS: Record<JobStageState, MessageDescriptor> = {
  ahead: msg`not begun`,
  now: msg`now`,
  stuck: msg`needs you`,
  done: msg`done`,
  skipped: msg`skipped`
}

function barColor(theme: Palette, state: JobStageState) {
  switch (state) {
    case 'now':
      return theme.signal
    case 'stuck':
      return theme.warn
    case 'done':
      return theme.textSecondary
    case 'ahead':
    case 'skipped':
      return theme.line2
  }
}

const shownStages = (stages: readonly JobStageView[]) => stages.filter(({ state }) => state !== 'skipped')

export function StageBars({ stages }: { stages: readonly JobStageView[] }) {
  const theme = useTheme()
  const { t } = useLingui()
  const shown = shownStages(stages)
  const current = stageNow(stages)
  const label = shown.map((stage) => `${stage.label}: ${t(STATE_LABELS[stage.state])}`).join(', ')
  return (
    <View
      accessible
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 }}
    >
      <View style={{ flexDirection: 'row', gap: 3 }}>
        {shown.map(({ stage, state }) => (
          <View key={stage} style={{ width: 13, height: 4, backgroundColor: barColor(theme, state) }} />
        ))}
      </View>
      {current ? (
        <Txt variant='caption' tone='secondary' numberOfLines={1} style={{ flexShrink: 1 }}>
          {current.label}
        </Txt>
      ) : null}
    </View>
  )
}

export function StageList({ stages }: { stages: readonly JobStageView[] }) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 8 }}>
      {shownStages(stages).map(({ stage, label, state }) => (
        <View
          key={stage}
          accessible
          accessibilityLabel={`${label}: ${t(STATE_LABELS[state])}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          {state === 'done' ? (
            <Icon name='check' size={13} color={theme.textSecondary} weight='semibold' />
          ) : (
            <StatusRing
              state={state === 'now' ? 'working' : state === 'stuck' ? 'needsYou' : 'read'}
              size={13}
              decorative
            />
          )}
          <Txt variant='small' tone={state === 'now' || state === 'stuck' ? 'primary' : 'secondary'}>
            {label}
          </Txt>
        </View>
      ))}
    </View>
  )
}
