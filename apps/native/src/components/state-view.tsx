import type { ReactNode } from 'react'

import { ActivityIndicator, View } from 'react-native'

import { Button } from '@/components/button'
import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

type Props = {
  title?: string
  message?: string
  loading?: boolean
  nearTop?: boolean
  action?: { label: string; onPress: () => void }
  children?: ReactNode
}

export function StateView({ title, message, loading, nearTop = false, action, children }: Props) {
  const theme = useTheme()
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: nearTop ? 'flex-start' : 'center',
        paddingTop: nearTop ? 72 : 0,
        paddingHorizontal: 44,
        paddingBottom: 60,
        gap: 8
      }}
    >
      {loading ? <ActivityIndicator color={theme.textSecondary} /> : null}
      {title ? (
        <Txt variant='stateTitle' weight='semibold' style={{ textAlign: 'center' }}>
          {title}
        </Txt>
      ) : null}
      {message ? (
        <Txt tone='secondary' selectable style={{ textAlign: 'center' }}>
          {message}
        </Txt>
      ) : null}
      {children}
      {action ? <Button label={action.label} onPress={action.onPress} /> : null}
    </View>
  )
}
