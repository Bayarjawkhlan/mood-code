import type { ReactNode } from 'react'

import { Linking, Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { webLink } from '@/features/bots/utils'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function SectionTitle({ title, count, trailing }: { title: string; count?: number; trailing?: ReactNode }) {
  return (
    <View
      style={{
        minHeight: 44,
        marginTop: 14,
        paddingLeft: 17,
        paddingRight: 17,
        flexDirection: 'row',
        alignItems: 'center'
      }}
    >
      <Txt variant='label' weight='medium' tone='secondary' accessibilityRole='header' style={{ flex: 1 }}>
        {count === undefined ? title : `${title} · ${count}`}
      </Txt>
      {trailing}
    </View>
  )
}

type RowProps = {
  leading?: ReactNode
  title: string
  titleLines?: number
  quiet?: boolean
  strong?: boolean
  detail?: string | null
  detailColor?: string
  note?: string
  noteColor?: string
  separator?: boolean
  trailing?: ReactNode
  label?: string
  hint?: string
  onPress?: () => void
  onLongPress?: () => void
}

export function Row(props: RowProps) {
  const { leading, title, titleLines = 2, quiet, strong, detail, detailColor, trailing, label, hint } = props
  const { note, noteColor, separator = true } = props
  const theme = useTheme()
  return (
    <Pressable
      onPress={props.onPress}
      onLongPress={props.onLongPress}
      disabled={!props.onPress}
      accessibilityRole={props.onPress ? 'button' : undefined}
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={({ pressed }) => ({ backgroundColor: pressed ? theme.surfaceGroup : theme.background })}
    >
      <View
        style={{
          minHeight: 52,
          paddingLeft: 17,
          paddingRight: 17,
          paddingVertical: 10,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12
        }}
      >
        {leading ? <View style={{ width: 18, alignItems: 'center' }}>{leading}</View> : null}
        <View style={{ flex: 1, gap: 2 }}>
          <Txt
            variant='meta'
            showsHidden
            weight={strong ? 'semibold' : 'medium'}
            tone={quiet ? 'secondary' : 'primary'}
            numberOfLines={titleLines}
          >
            {title}
          </Txt>
          {detail ? (
            <Txt variant='caption' showsHidden color={detailColor ?? theme.textSecondary} numberOfLines={2}>
              {detail}
            </Txt>
          ) : null}
          {note ? (
            <Txt variant='caption' color={noteColor ?? theme.textSecondary} numberOfLines={2}>
              {note}
            </Txt>
          ) : null}
        </View>
        {trailing}
      </View>
      {separator ? (
        <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: leading ? 47 : 17 }} />
      ) : null}
    </Pressable>
  )
}

export function Age({ children }: { children: string }) {
  return (
    <Txt variant='caption' tone='secondary' mono maxFontSizeMultiplier={1.4} style={{ fontVariant: ['tabular-nums'] }}>
      {children}
    </Txt>
  )
}

export function MoreRow({ label, open, onPress }: { label: string; open?: boolean; onPress: () => void }) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityState={{ expanded: open }}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 17,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Txt variant='meta' tone='secondary' style={{ flex: 1 }}>
        {label}
      </Txt>
      <Icon name={open ? 'chevronUp' : 'chevronDown'} size={12} color={theme.chevron} weight='semibold' />
    </Pressable>
  )
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: 2 }}>
      <Txt variant='caption' tone='secondary'>
        {label}
      </Txt>
      {typeof children === 'string' ? (
        <Txt variant='meta' selectable showsHidden>
          {children}
        </Txt>
      ) : (
        children
      )}
    </View>
  )
}

export function Banner({ icon, children }: { icon: IconName; children: ReactNode }) {
  const theme = useTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 10,
        padding: 14,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <Icon
        name={icon}
        size={16}
        color={icon === 'info' ? theme.textSecondary : theme.warning}
        style={{ marginTop: 2 }}
      />
      <View style={{ flex: 1, gap: 8 }}>
        {typeof children === 'string' ? <Txt variant='meta'>{children}</Txt> : children}
      </View>
    </View>
  )
}

export function LinkLine({ url }: { url: string | null }) {
  const theme = useTheme()
  const { t } = useLingui()
  const link = webLink(url)
  if (link === null) return null
  return (
    <Pressable
      onPress={() => void Linking.openURL(link)}
      hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }}
      accessibilityRole='link'
      accessibilityLabel={t`Open the link ${link}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 5,
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Icon name='link' size={12} color={theme.tint} />
      <Txt variant='caption' tone='tint' numberOfLines={1} ellipsizeMode='middle' style={{ flexShrink: 1 }}>
        {link.replace(/^https?:\/\//, '')}
      </Txt>
    </Pressable>
  )
}
