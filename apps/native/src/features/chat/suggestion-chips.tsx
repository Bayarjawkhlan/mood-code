import { Pressable, ScrollView } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import * as Haptics from 'expo-haptics'
import Animated from 'react-native-reanimated'

import { Txt } from '@/components/text'
import { appear } from '@/lib/motion'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function SuggestionChips({ prompts, onPick }: { prompts: readonly string[]; onPick: (text: string) => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  return (
    <Animated.View entering={appear}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps='always'
        contentContainerStyle={{ gap: 8, paddingHorizontal: 1 }}
      >
        {prompts.map((prompt) => (
          <Pressable
            key={prompt}
            onPress={() => {
              void Haptics.selectionAsync()
              onPick(prompt)
            }}
            accessibilityRole='button'
            accessibilityHint={t`Puts it in the message box without sending it`}
            hitSlop={{ top: 5, bottom: 5 }}
            style={({ pressed }) => ({
              minHeight: 34,
              maxWidth: 260,
              justifyContent: 'center',
              paddingHorizontal: 12,
              borderRadius: RADIUS,
              borderWidth: HAIRLINE,
              borderColor: theme.line2,
              backgroundColor: pressed ? theme.selected : theme.background
            })}
          >
            <Txt variant='small' tone='secondary' numberOfLines={1}>
              {prompt.replace(/\s+/g, ' ')}
            </Txt>
          </Pressable>
        ))}
      </ScrollView>
    </Animated.View>
  )
}
