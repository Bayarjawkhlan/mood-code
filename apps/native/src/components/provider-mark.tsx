import { View } from 'react-native'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

export function ProviderMark({ agent, size = 16 }: { agent: string; size?: number }) {
  const theme = useTheme()
  const claude = agent.toLowerCase().includes('claude')
  return (
    <View style={{ width: size + 4, height: size + 2 }} accessibilityLabel={claude ? 'Claude' : agent}>
      {claude ? (
        <Icon name='asterisk' size={size} color={theme.brandClaude} weight='bold' />
      ) : (
        <Icon name='globe' size={size} color={theme.brandCodex} weight='light' />
      )}
      <Txt
        weight='semibold'
        maxFontSizeMultiplier={1}
        color={theme.text}
        style={{ position: 'absolute', right: -2, bottom: -2, fontSize: 6.5, lineHeight: 8 }}
      >
        {claude ? 'CL' : 'CX'}
      </Txt>
    </View>
  )
}
