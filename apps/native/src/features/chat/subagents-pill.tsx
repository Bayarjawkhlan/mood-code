import { Pressable } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { TurnSubThreadsView } from '@mood-code/protocol'
import Animated from 'react-native-reanimated'

import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { subagentsRunningLabel } from '@/features/threads/utils'
import { appear, disappear } from '@/lib/motion'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const HEIGHT = 34

export function SubagentsPill({ counts, onPress }: { counts: TurnSubThreadsView; onPress: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { running, started } = counts
  return (
    <Animated.View entering={appear} exiting={disappear}>
      <Pressable
        onPress={onPress}
        accessibilityRole='button'
        accessibilityLabel={subagentsRunningLabel(t, counts)}
        accessibilityHint={t`Shows the subagents of this turn`}
        hitSlop={6}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <Glass
          interactive
          style={{
            height: HEIGHT,
            borderRadius: RADIUS,
            paddingHorizontal: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7
          }}
        >
          <Icon name='subagent' size={15} color={theme.text} />
          <Txt variant='meta' weight='semibold' style={{ fontVariant: ['tabular-nums'] }}>
            {running}/{started}
          </Txt>
        </Glass>
      </Pressable>
    </Animated.View>
  )
}

export const SUBAGENTS_PILL_SPACE = HEIGHT + 10
