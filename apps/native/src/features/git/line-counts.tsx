import { View } from 'react-native'

import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

export function LineCounts({ added, removed }: { added: number; removed: number }) {
  const theme = useTheme()
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {added > 0 ? (
        <Txt variant='caption' mono color={theme.success} style={{ fontVariant: ['tabular-nums'] }}>
          +{added}
        </Txt>
      ) : null}
      {removed > 0 ? (
        <Txt variant='caption' mono color={theme.danger} style={{ fontVariant: ['tabular-nums'] }}>
          −{removed}
        </Txt>
      ) : null}
    </View>
  )
}
