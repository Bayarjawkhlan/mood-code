import type { ReactNode } from 'react'

import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { router } from 'expo-router'

import { GlassCircle } from '@/components/glass'
import { Icon } from '@/components/icon'
import { SheetHeader } from '@/components/sheet-header'
import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

export function CancelHeader({ title, right }: { title: string; right?: ReactNode }) {
  const { t } = useLingui()
  return (
    <SheetHeader
      title={title}
      left={<GlassCircle icon='close' label={t`Cancel`} onPress={() => router.back()} />}
      right={right}
    />
  )
}

export function Label({ children, hint }: { children: string; hint?: string }) {
  return (
    <View style={{ paddingHorizontal: 23, paddingTop: 22, paddingBottom: 8, gap: 3 }}>
      <Txt variant='label' weight='medium' tone='secondary' accessibilityRole='header'>
        {children}
      </Txt>
      {hint ? (
        <Txt variant='caption' tone='secondary'>
          {hint}
        </Txt>
      ) : null}
    </View>
  )
}

type ChoiceProps = {
  title: string
  detail?: string | null
  detailColor?: string
  selected: boolean
  separator?: boolean
  multiple?: boolean
  onPress: () => void
}

export function Choice({ title, detail, detailColor, selected, separator, multiple = false, onPress }: ChoiceProps) {
  const theme = useTheme()
  const off = multiple ? theme.textTertiary : 'transparent'
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      accessibilityState={{ checked: selected }}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.selected : 'transparent' })}
    >
      <View
        style={{
          minHeight: 48,
          paddingHorizontal: 14,
          paddingVertical: 9,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12
        }}
      >
        {multiple ? (
          <Icon name={selected ? 'checkCircleFill' : 'circle'} size={21} color={selected ? theme.tint : off} />
        ) : null}
        <View style={{ flex: 1, gap: 1 }}>
          <Txt numberOfLines={3}>{title}</Txt>
          {detail ? (
            <Txt variant='caption' color={detailColor ?? theme.textSecondary}>
              {detail}
            </Txt>
          ) : null}
        </View>
        {multiple ? null : <Icon name='check' size={16} color={selected ? theme.tint : off} weight='semibold' />}
      </View>
      {separator ? <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 14 }} /> : null}
    </Pressable>
  )
}
