import { type StyleProp, TextInput, View, type ViewStyle } from 'react-native'

import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { FONTS } from '@/theme/fonts'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

type Props = {
  value: string
  onChangeText: (text: string) => void
  placeholder: string
  autoFocus?: boolean
  style?: StyleProp<ViewStyle>
}

export function SearchField({ value, onChangeText, placeholder, autoFocus, style }: Props) {
  const theme = useTheme()
  return (
    <Glass interactive style={[{ height: 48, borderRadius: RADIUS }, style]}>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, gap: 9 }}>
        <Icon name='search' size={18} color={theme.textSecondary} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.textSecondary}
          autoFocus={autoFocus}
          autoCorrect={false}
          autoCapitalize='none'
          returnKeyType='search'
          enablesReturnKeyAutomatically
          clearButtonMode='while-editing'
          selectionColor={theme.tint}
          style={{
            flex: 1,
            fontFamily: FONTS.regular,
            fontSize: 17,
            color: theme.text,
            paddingVertical: 0,
            height: 48
          }}
        />
      </View>
    </Glass>
  )
}
