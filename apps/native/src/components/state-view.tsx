import type { ReactNode } from 'react'

import { ActivityIndicator, Pressable, View } from 'react-native'

import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

type Props = {
  title?: string
  message?: string
  loading?: boolean
  action?: { label: string; onPress: () => void }
  children?: ReactNode
}

export function StateView({ title, message, loading, action, children }: Props) {
  const theme = useTheme()
  return (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 44,
        paddingBottom: 60,
        gap: 8
      }}
    >
      {loading ? <ActivityIndicator color={theme.textSecondary} /> : null}
      {title ? (
        <Txt variant='stateTitle' weight='bold' style={{ textAlign: 'center' }}>
          {title}
        </Txt>
      ) : null}
      {message ? (
        <Txt tone='secondary' selectable style={{ textAlign: 'center' }}>
          {message}
        </Txt>
      ) : null}
      {children}
      {action ? <PillButton label={action.label} onPress={action.onPress} /> : null}
    </View>
  )
}

type PillProps = {
  label: string
  onPress: () => void
  kind?: 'primary' | 'secondary' | 'destructive'
  disabled?: boolean
  grow?: boolean
}

export function PillButton({ label, onPress, kind = 'secondary', disabled, grow }: PillProps) {
  const theme = useTheme()
  const background = kind === 'primary' ? theme.tint : kind === 'destructive' ? theme.dangerSurface : theme.surfaceGroup
  const color = kind === 'primary' ? theme.onTint : kind === 'destructive' ? theme.danger : theme.text
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='button'
      style={({ pressed }) => ({
        marginTop: 8,
        height: 50,
        paddingHorizontal: 22,
        borderRadius: 25,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: background,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
        alignSelf: grow ? 'stretch' : 'center'
      })}
    >
      <Txt weight='semibold' color={color}>
        {label}
      </Txt>
    </Pressable>
  )
}
