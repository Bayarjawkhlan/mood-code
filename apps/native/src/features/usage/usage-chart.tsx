import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { UsageView } from '@mood-code/protocol'

import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

import { type Measure, barHeights } from './utils'

const CHART_HEIGHT = 180

type Props = { usage: UsageView; measure: Measure }

export function UsageChart({ usage, measure }: Props) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const heights = barHeights(usage, measure)
  const format = new Intl.DateTimeFormat(
    i18n.locale,
    usage.hourly ? { hour: 'numeric' } : { month: 'short', day: 'numeric' }
  )
  const first = usage.series[0]
  const last = usage.series.at(-1)
  return (
    <View style={{ gap: 10 }}>
      <View
        accessible
        accessibilityRole='image'
        accessibilityLabel={measure === 'cost' ? t`Cost over time` : t`Tokens over time`}
        style={{ height: CHART_HEIGHT, flexDirection: 'row', alignItems: 'flex-end', gap: heights.length > 40 ? 1 : 3 }}
      >
        {heights.map((height, index) => (
          <View
            key={usage.series[index]?.start ?? index}
            style={{
              flex: 1,
              height: Math.max(height * CHART_HEIGHT, 1),
              borderTopLeftRadius: 2,
              borderTopRightRadius: 2,
              backgroundColor: height > 0 ? theme.tint : theme.rule
            }}
          />
        ))}
      </View>
      {first && last ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Txt variant='caption' tone='secondary'>
            {format.format(first.start)}
          </Txt>
          <Txt variant='caption' tone='secondary'>
            {format.format(last.start)}
          </Txt>
        </View>
      ) : null}
    </View>
  )
}
