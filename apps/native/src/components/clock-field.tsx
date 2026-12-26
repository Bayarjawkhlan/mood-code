import { View } from 'react-native'

import { DateTimePicker } from '@expo/ui/community/datetime-picker'
import { useLingui } from '@lingui/react/macro'

import { useTheme } from '@/theme/use-theme'

type Props = { hour: number; minute: number; onChange: (hour: number, minute: number) => void }

export function ClockField({ hour, minute, onChange }: Props) {
  const theme = useTheme()
  const { i18n } = useLingui()
  return (
    <View style={{ paddingRight: 8 }}>
      <DateTimePicker
        value={new Date(2000, 0, 1, hour, minute)}
        mode='time'
        display='compact'
        locale={i18n.locale}
        themeVariant={theme.scheme}
        accentColor={theme.tint}
        onValueChange={(_, date) => onChange(date.getHours(), date.getMinutes())}
      />
    </View>
  )
}
