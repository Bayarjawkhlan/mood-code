import type { ReactNode } from 'react'

import { Pressable, type StyleProp, View, type ViewStyle } from 'react-native'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function SectionHeader({ title }: { title: string }) {
  return (
    <Txt
      variant='label'
      weight='medium'
      tone='secondary'
      accessibilityRole='header'
      style={{ paddingHorizontal: 23, paddingTop: 24, paddingBottom: 10 }}
    >
      {title}
    </Txt>
  )
}

export function GroupCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const theme = useTheme()
  return (
    <View
      style={[
        {
          marginHorizontal: 17,
          borderRadius: RADIUS,
          backgroundColor: theme.surfaceGroup,
          borderWidth: HAIRLINE,
          borderColor: theme.line,
          overflow: 'hidden'
        },
        style
      ]}
    >
      {children}
    </View>
  )
}

type RowProps = {
  icon?: IconName
  leading?: ReactNode
  label: string
  subtitle?: string
  value?: string
  trailing?: ReactNode
  chevron?: boolean
  destructive?: boolean
  separator?: boolean
  onPress?: () => void
}

export function GroupRow({
  icon,
  leading,
  label,
  subtitle,
  value,
  trailing,
  chevron,
  destructive,
  separator,
  onPress
}: RowProps) {
  const theme = useTheme()
  const tint = destructive ? theme.danger : theme.text
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.selected : 'transparent' })}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: subtitle ? 62 : 47,
          paddingLeft: 14,
          paddingRight: 16,
          gap: 12
        }}
      >
        <View style={{ width: 18, alignItems: 'center' }}>
          {leading ?? (icon ? <Icon name={icon} size={18} color={tint} /> : null)}
        </View>
        <View style={{ flex: 1, paddingVertical: 10, gap: 1 }}>
          <Txt numberOfLines={2} color={tint} weight={subtitle ? 'semibold' : 'regular'}>
            {label}
          </Txt>
          {subtitle ? (
            <Txt variant='meta' tone='secondary' numberOfLines={1} ellipsizeMode='middle'>
              {subtitle}
            </Txt>
          ) : null}
        </View>
        {value ? (
          <Txt variant='meta' tone='secondary' numberOfLines={1} ellipsizeMode='middle' style={{ maxWidth: '45%' }}>
            {value}
          </Txt>
        ) : null}
        {trailing}
        {chevron ? <Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' /> : null}
      </View>
      {separator ? <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 44 }} /> : null}
    </Pressable>
  )
}
