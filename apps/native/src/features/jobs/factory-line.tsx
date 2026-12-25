import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { JobFactoryView } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Icon } from '@/components/icon'
import { StatusRing } from '@/components/status-ring'
import { Txt } from '@/components/text'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function FactoryLine({ factory }: { factory: JobFactoryView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { paused, running, total, text } = factory
  const state = paused ? t`Factory paused` : t`Factory running`
  const room = t`${running} of ${total} at once`
  return (
    <Pressable
      onPress={() => router.push('/job-factory')}
      accessibilityRole='button'
      accessibilityLabel={`${state}, ${room}. ${text}`}
      accessibilityHint={t`Changes how jobs start`}
      style={({ pressed }) => ({
        marginHorizontal: 16,
        minHeight: 52,
        paddingHorizontal: 14,
        paddingVertical: 9,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: pressed ? theme.selected : theme.surfaceGroup
      })}
    >
      {paused ? (
        <Icon name='limit' size={14} color={theme.warn} />
      ) : (
        <StatusRing state={running > 0 ? 'working' : 'idle'} size={14} decorative />
      )}
      <View style={{ flex: 1, gap: 1 }}>
        <Txt variant='small' weight='medium'>
          {`${state} · ${room}`}
        </Txt>
        <Txt variant='caption' tone='secondary' numberOfLines={2}>
          {text}
        </Txt>
      </View>
      <Icon name='chevronRight' size={12} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}
