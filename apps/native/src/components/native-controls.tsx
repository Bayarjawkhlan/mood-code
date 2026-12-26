import { Host, Slider, Switch } from '@expo/ui'
import { labelsHidden, tint } from '@expo/ui/swift-ui/modifiers'

import { useTheme } from '@/theme/use-theme'

const IOS = process.env.EXPO_OS === 'ios'

type SwitchProps = { value: boolean; onValueChange: (value: boolean) => void; disabled?: boolean; label?: string }

export function NativeSwitch({ value, onValueChange, disabled, label }: SwitchProps) {
  const theme = useTheme()
  return (
    <Host matchContents colorScheme={theme.scheme}>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        // SwiftUI hides it and VoiceOver reads it; Compose would draw it beside the switch.
        label={IOS ? label : undefined}
        modifiers={IOS ? [labelsHidden(), tint(theme.tint)] : undefined}
      />
    </Host>
  )
}

type SliderProps = { value: number; min: number; max: number; step: number; onValueChange: (value: number) => void }

export function NativeSlider({ value, min, max, step, onValueChange }: SliderProps) {
  const theme = useTheme()
  return (
    <Host matchContents={{ vertical: true }} colorScheme={theme.scheme} style={{ flex: 1 }}>
      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        onValueChange={onValueChange}
        modifiers={IOS ? [tint(theme.tint)] : undefined}
      />
    </Host>
  )
}
