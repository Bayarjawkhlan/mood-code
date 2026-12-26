import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobColumn } from '@mood-code/protocol'

import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { type ColumnCounts, JOB_COLUMNS } from '@/features/jobs/board'
import { COLUMN_LABELS } from '@/features/jobs/labels'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const MAX_SCALE = 1.4
const INSET = 3

type Props = { column: JobColumn; counts: ColumnCounts; needsYou: number; onChoose: (column: JobColumn) => void }

export function ColumnTabs({ column, counts, needsYou, onChoose }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <View
      accessibilityRole='tablist'
      accessibilityLabel={t`Columns of the board`}
      style={{
        flexDirection: 'row',
        marginHorizontal: 16,
        padding: INSET,
        borderRadius: RADIUS + INSET,
        backgroundColor: theme.surfaceGroup,
        borderWidth: HAIRLINE,
        borderColor: theme.line
      }}
    >
      {JOB_COLUMNS.map((option) => {
        const selected = option === column
        const label = t(COLUMN_LABELS[option])
        const count = counts[option]
        const waits = option === 'waiting' && needsYou > 0
        return (
          <Pressable
            key={option}
            onPress={() => onChoose(option)}
            accessibilityRole='tab'
            accessibilityState={{ selected }}
            accessibilityLabel={waits ? t`${label}, ${count}, ${needsYou} need you` : `${label}, ${count}`}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: 48,
              paddingHorizontal: 4,
              paddingVertical: 5,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 1,
              borderRadius: RADIUS,
              borderWidth: HAIRLINE,
              borderColor: selected ? theme.line2 : 'transparent',
              backgroundColor: selected ? theme.background : 'transparent',
              opacity: pressed && !selected ? 0.6 : 1
            })}
          >
            <Txt
              variant='caption'
              weight={selected ? 'medium' : 'regular'}
              tone={selected ? 'primary' : 'secondary'}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
              maxFontSizeMultiplier={MAX_SCALE}
            >
              {label}
            </Txt>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {waits ? <StatusRing state='needsYou' size={11} decorative /> : null}
              <Txt
                variant='caption'
                mono
                tone={selected ? 'primary' : 'secondary'}
                maxFontSizeMultiplier={MAX_SCALE}
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {count}
              </Txt>
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}
