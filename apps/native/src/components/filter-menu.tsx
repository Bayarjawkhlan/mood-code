import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import * as Haptics from 'expo-haptics'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { readableTextOn } from '@/lib/color'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export type FilterOption = { id: string; label: string }

type Props = {
  header: string
  allLabel: string
  options: readonly FilterOption[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  // The chip's text and icon while nothing is picked, when they differ from the menu's first row.
  placeholder?: string
  icon?: IconName
  // A chip whose default is a real choice (Open) stays plain while that choice is picked.
  highlight?: boolean
}

const ALL = 'all'
const HEADER = 'header'
const OPTION = 'option:'

function menuActions(header: string, allLabel: string, options: readonly FilterOption[], selectedId: string | null) {
  const choices: MenuAction[] = [
    { id: ALL, title: allLabel, state: selectedId === null ? 'on' : 'off' },
    ...options.map((option): MenuAction => ({
      id: OPTION + option.id,
      title: option.label,
      state: option.id === selectedId ? 'on' : 'off'
    }))
  ]
  // iOS shows `title` as the menu's header; Compose menus have no title slot, so Android gets a disabled first row.
  if (process.env.EXPO_OS !== 'android') return choices
  return [
    { id: HEADER, title: header, attributes: { disabled: true } },
    { id: 'choices', title: header, displayInline: true, subactions: choices }
  ]
}

export function FilterMenu({ header, allLabel, options, selectedId, onSelect, placeholder, icon, highlight }: Props) {
  const theme = useTheme()
  const selected = options.find((option) => option.id === selectedId)
  const picked = selected !== undefined
  const active = highlight ?? picked
  const label = selected?.label ?? placeholder ?? allLabel
  const textColor = active ? readableTextOn(theme.tint) : theme.text

  const choose = (event: string) => {
    if (event === HEADER) return
    const id = event === ALL ? null : event.slice(OPTION.length)
    if (id !== selectedId) void Haptics.selectionAsync()
    onSelect(id)
  }

  return (
    <MenuView
      title={header}
      actions={menuActions(header, allLabel, options, picked ? selectedId : null)}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
      colorScheme={theme.scheme}
    >
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={header}
        accessibilityValue={{ text: label }}
        style={{
          height: 34,
          maxWidth: 230,
          paddingHorizontal: 14,
          borderRadius: RADIUS,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          borderWidth: active ? 0 : 0.5,
          borderColor: theme.glassBorder,
          backgroundColor: active ? theme.tint : theme.glass,
          boxShadow: active || theme.scheme === 'dark' ? undefined : '0 1px 4px rgba(0, 0, 0, 0.05)'
        }}
      >
        {icon ? <Icon name={icon} size={15} color={textColor} /> : null}
        <Txt
          variant='meta'
          weight={active ? 'medium' : 'regular'}
          color={textColor}
          numberOfLines={1}
          maxFontSizeMultiplier={1.4}
        >
          {label}
        </Txt>
        <Icon name='chevronDown' size={11} color={active ? textColor : theme.textSecondary} weight='semibold' />
      </View>
    </MenuView>
  )
}
