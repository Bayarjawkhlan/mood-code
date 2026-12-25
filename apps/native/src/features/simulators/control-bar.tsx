import type { ReactNode } from 'react'

import { Pressable, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { SimulatorKey, SimulatorPlatform } from '@mood-code/protocol'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { useTheme } from '@/theme/use-theme'

export const SIDES = { small: 700, normal: 1100, sharp: 1600 } as const

export type Sharpness = keyof typeof SIDES

type FaceProps = { icon: IconName; label: string; color?: string; disabled?: boolean; selected?: boolean }

function Face({ icon, label, color, disabled = false, selected = false }: FaceProps) {
  const theme = useTheme()
  const tint = disabled ? theme.textDisabled : (color ?? (selected ? theme.tint : theme.text))
  return (
    <View style={{ height: 52, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
      <Icon name={icon} size={21} color={tint} />
      <Txt
        variant='tab'
        color={disabled ? theme.textDisabled : (color ?? (selected ? theme.tint : theme.textSecondary))}
        numberOfLines={1}
        maxFontSizeMultiplier={1.2}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {label}
      </Txt>
    </View>
  )
}

function BarButton({ onPress, ...face }: FaceProps & { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={face.disabled}
      accessibilityRole='button'
      accessibilityLabel={face.label}
      accessibilityState={{ disabled: face.disabled ?? false, selected: face.selected ?? false }}
      style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.5 : 1 })}
    >
      <Face {...face} />
    </Pressable>
  )
}

type BarMenuProps = FaceProps & { title: string; actions: MenuAction[]; onChoose: (id: string) => void }

function BarMenu({ title, actions, onChoose, ...face }: BarMenuProps) {
  const theme = useTheme()
  const content: ReactNode = (
    <View
      accessible
      accessibilityRole='button'
      accessibilityLabel={face.label}
      accessibilityState={{ disabled: face.disabled ?? false }}
      style={{ minWidth: 52 }}
    >
      <Face {...face} />
    </View>
  )
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      {face.disabled ? (
        content
      ) : (
        <MenuView
          title={title}
          actions={actions}
          colorScheme={theme.scheme}
          onPressAction={({ nativeEvent }) => onChoose(nativeEvent.event)}
        >
          {content}
        </MenuView>
      )}
    </View>
  )
}

export type Typing = 'text' | 'link' | null

type Props = {
  platform: SimulatorPlatform
  canInput: boolean
  canShutDown: boolean
  typing: Typing
  zoom: 1 | 2
  sharpness: Sharpness
  onKey: (key: SimulatorKey) => void
  onTyping: (typing: Typing) => void
  onZoom: (zoom: 1 | 2) => void
  onSharpness: (sharpness: Sharpness) => void
  onShutDown: () => void
}

export function ControlBar(props: Props) {
  const { platform, canInput, canShutDown, typing, zoom, sharpness, onKey, onTyping, onZoom, onSharpness } = props
  const theme = useTheme()
  const { t } = useLingui()
  const disabled = !canInput
  const isSharpness = (id: string): id is Sharpness => id in SIDES

  const chooseSize = (id: string) => {
    if (id === 'fit' || id === 'double') onZoom(id === 'fit' ? 1 : 2)
    if (isSharpness(id)) onSharpness(id)
  }

  const names: Record<Sharpness, string> = {
    small: t`Small, uses less data`,
    normal: t`Normal`,
    sharp: t`Sharp, a little slower`
  }

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 }}>
      <BarButton icon='home' label={t`Home`} disabled={disabled} onPress={() => onKey('home')} />
      {platform === 'android' ? (
        <BarButton icon='arrowLeft' label={t`Back`} disabled={disabled} onPress={() => onKey('back')} />
      ) : null}
      <BarButton
        icon='keyboard'
        label={t`Keyboard`}
        disabled={disabled}
        selected={typing === 'text'}
        onPress={() => onTyping(typing === 'text' ? null : 'text')}
      />
      <BarButton
        icon='link'
        label={t`Link`}
        disabled={disabled}
        selected={typing === 'link'}
        onPress={() => onTyping(typing === 'link' ? null : 'link')}
      />
      <BarMenu
        icon='lock'
        label={t`Lock`}
        title={t`Screen lock`}
        disabled={disabled}
        actions={[
          { id: 'lock', title: t`Lock`, image: 'lock' },
          { id: 'unlock', title: t`Unlock`, image: 'lock.open' }
        ]}
        onChoose={(id) => onKey(id === 'unlock' ? 'unlock' : 'lock')}
      />
      <BarMenu
        icon='size'
        label={t`Size`}
        title={t`Size`}
        actions={[
          {
            id: 'zoom',
            title: t`On this phone`,
            displayInline: true,
            subactions: [
              { id: 'fit', title: t`Whole screen`, state: zoom === 1 ? 'on' : 'off' },
              { id: 'double', title: t`Twice as large`, state: zoom === 2 ? 'on' : 'off' }
            ]
          },
          {
            id: 'sharpness',
            title: t`Picture`,
            displayInline: true,
            subactions: (['small', 'normal', 'sharp'] as const).map((id) => ({
              id,
              title: names[id],
              state: sharpness === id ? ('on' as const) : ('off' as const)
            }))
          }
        ]}
        onChoose={chooseSize}
      />
      <BarButton
        icon='power'
        label={t({ message: 'Shut down', context: 'simulator bar' })}
        color={canShutDown ? theme.danger : undefined}
        disabled={!canShutDown}
        onPress={props.onShutDown}
      />
    </View>
  )
}
