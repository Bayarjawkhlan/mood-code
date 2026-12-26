import type { ReactNode } from 'react'

import { View } from 'react-native'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

type Props = {
  leading: ReactNode
  text: string
  accessibilityLabel: string
  fixed?: boolean
  color?: string
}

// The trigger of a native menu: a plain View, because SwiftUI owns the tap.
export function MenuLabel({ leading, text, accessibilityLabel, fixed = false, color }: Props) {
  const theme = useTheme()
  return (
    <View
      accessible
      accessibilityRole={fixed ? undefined : 'button'}
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: 8 }}
    >
      {leading}
      <Txt variant='small' color={color ?? theme.textSecondary} numberOfLines={1} style={{ maxWidth: 200 }}>
        {text}
      </Txt>
      {fixed ? null : <Icon name='chevronDown' size={9} color={theme.textSecondary} weight='semibold' />}
    </View>
  )
}
