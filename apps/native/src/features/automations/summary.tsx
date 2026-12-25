import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { whenText } from '@/features/jobs/times'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const TIMES_SHOWN = 3

type TimesProps = { times: readonly number[]; timeZone?: string | null }

export function NextTimes({ times, timeZone }: TimesProps) {
  const theme = useTheme()
  const { t } = useLingui()
  if (times.length === 0) return null
  const text = times
    .slice(0, TIMES_SHOWN)
    .map((at) => whenText(t, at))
    .join('  ·  ')
  const isElsewhere = timeZone != null && timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Icon name='clock' size={14} color={theme.textSecondary} style={{ marginTop: 3 }} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant='meta' tone='secondary'>
          {t`Next: ${text}`}
        </Txt>
        {isElsewhere ? (
          <Txt variant='caption' tone='secondary'>
            {t`Shown in your time. The computer runs it by the clock of ${timeZone}.`}
          </Txt>
        ) : null}
      </View>
    </View>
  )
}

export function Summary({ sentence, times, timeZone }: { sentence: string } & TimesProps) {
  const theme = useTheme()
  return (
    <View
      accessibilityLiveRegion='polite'
      style={{
        marginHorizontal: 17,
        padding: 14,
        gap: 8,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <Txt weight='medium' showsHidden>
        {sentence}
      </Txt>
      <NextTimes times={times} timeZone={timeZone} />
    </View>
  )
}

export function CommandBox({ command }: { command: string }) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <View
      style={{
        padding: 14,
        gap: 8,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.warn,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Icon name='terminal' size={15} color={theme.warn} style={{ marginTop: 3 }} />
        <Txt variant='meta' style={{ flex: 1 }}>
          {t`Before each run this command runs on the computer. The agent starts only if it succeeds.`}
        </Txt>
      </View>
      <Txt variant='codeSmall' mono selectable showsHidden style={{ lineHeight: 18 }}>
        {command}
      </Txt>
    </View>
  )
}
