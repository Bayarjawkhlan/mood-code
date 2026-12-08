import { Pressable, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { THEME_FAMILIES, type ThemeFamilyId } from '@mood-code/themes'
import * as Haptics from 'expo-haptics'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { NativeSlider } from '@/components/native-controls'
import { Txt } from '@/components/text'
import { setAppearance, setSettings } from '@/connection/session'
import type { Appearance } from '@/connection/storage'
import { SwitchRow } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { TERMINAL_FONT_SIZE, TEXT_SIZE } from '@/lib/text-size'
import { useConnection } from '@/stores/connection'
import { FONTS } from '@/theme/fonts'
import type { Palette } from '@/theme/palette'
import { paletteFor } from '@/theme/themes'
import { useTheme } from '@/theme/use-theme'

function PhoneSketch({ palette }: { palette: Palette }) {
  return (
    <View style={{ flex: 1, backgroundColor: palette.background, padding: 7, gap: 5 }}>
      <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
        <View style={{ width: 5, height: 5, borderRadius: 2.5, backgroundColor: palette.tint }} />
        <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: palette.textTertiary }} />
      </View>
      <View style={{ width: '70%', height: 4, borderRadius: 2, backgroundColor: palette.selected }} />
      <View style={{ width: '50%', height: 4, borderRadius: 2, backgroundColor: palette.selected }} />
      <View
        style={{
          alignSelf: 'flex-end',
          width: '60%',
          height: 10,
          borderRadius: 5,
          backgroundColor: palette.userBubble,
          marginTop: 'auto'
        }}
      />
    </View>
  )
}

type SchemeTileProps = {
  label: string
  value: Appearance
  selected: boolean
  light: Palette
  dark: Palette
}

function SchemeTile({ label, value, selected, light, dark }: SchemeTileProps) {
  const theme = useTheme()
  const choose = () => {
    if (selected) return
    void Haptics.selectionAsync()
    setAppearance(value)
  }
  return (
    <Pressable
      onPress={choose}
      accessibilityRole='radio'
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={{
        flex: 1,
        alignItems: 'center',
        gap: 10,
        paddingTop: 14,
        paddingBottom: 12,
        borderRadius: 22,
        borderCurve: 'continuous',
        backgroundColor: theme.surfaceGroup,
        borderWidth: 2,
        borderColor: selected ? theme.tint : 'transparent'
      }}
    >
      <View
        style={{
          width: 52,
          height: 88,
          borderRadius: 13,
          borderCurve: 'continuous',
          borderWidth: 2,
          borderColor: theme.rule,
          overflow: 'hidden',
          flexDirection: 'row'
        }}
      >
        {value !== 'dark' ? <PhoneSketch palette={light} /> : null}
        {value !== 'light' ? <PhoneSketch palette={dark} /> : null}
      </View>
      <Txt variant='meta' weight={selected ? 'semibold' : 'regular'} tone={selected ? 'primary' : 'secondary'}>
        {label}
      </Txt>
    </Pressable>
  )
}

function Swatch({ palette }: { palette: Palette }) {
  const theme = useTheme()
  return (
    <View
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: palette.background,
        borderWidth: 1,
        borderColor: theme.rule,
        overflow: 'hidden',
        alignItems: 'flex-end',
        justifyContent: 'flex-end'
      }}
    >
      <View style={{ width: 22, height: 22, borderTopLeftRadius: 22, backgroundColor: palette.tint }} />
    </View>
  )
}

function ThemeCard({ id, label, selected }: { id: ThemeFamilyId; label: string; selected: boolean }) {
  const theme = useTheme()
  const choose = () => {
    if (selected) return
    void Haptics.selectionAsync()
    setSettings({ theme: id })
  }
  return (
    <Pressable
      onPress={choose}
      accessibilityRole='radio'
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={{
        width: '48.5%',
        padding: 14,
        gap: 14,
        borderRadius: 22,
        borderCurve: 'continuous',
        backgroundColor: theme.surfaceGroup,
        borderWidth: 2,
        borderColor: selected ? theme.tint : 'transparent'
      }}
    >
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Swatch palette={paletteFor(id, 'light')} />
        <Swatch palette={paletteFor(id, 'dark')} />
      </View>
      <Txt weight={selected ? 'semibold' : 'regular'} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  )
}

function SliderRow({
  label,
  value,
  min,
  max,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  const theme = useTheme()
  const { t } = useLingui()
  const change = (next: number) => {
    const rounded = Math.round(next)
    if (rounded === value) return
    void Haptics.selectionAsync()
    onChange(rounded)
  }
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Txt style={{ flex: 1 }}>{label}</Txt>
        <Txt variant='meta' tone='secondary'>{t`${value} pt`}</Txt>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Txt variant='caption' color={theme.textSecondary} style={{ fontSize: 13 }}>
          A
        </Txt>
        <NativeSlider value={value} min={min} max={max} step={1} onValueChange={change} />
        <Txt variant='body' color={theme.textSecondary} style={{ fontSize: 22, lineHeight: 26 }}>
          A
        </Txt>
      </View>
    </View>
  )
}

function Rule() {
  const theme = useTheme()
  return <View style={{ height: 0.5, backgroundColor: theme.separator }} />
}

function TerminalPreview({ size }: { size: number }) {
  const theme = useTheme()
  const colors = theme.terminal
  const line = { fontFamily: FONTS.mono, fontSize: size, lineHeight: Math.round(size * 1.5) }
  const span = (text: string, color: string) => (
    <Txt mono color={color} style={line}>
      {text}
    </Txt>
  )
  return (
    <View style={{ backgroundColor: colors.background, padding: 16 }}>
      <Txt mono color={colors.foreground} style={line} numberOfLines={1}>
        {span('→ ', colors.green)}
        {span('mood-code ', colors.cyan)}
        {span('git:(', colors.blue)}
        {span('main', colors.red)}
        {span(') ', colors.blue)}
        pnpm dev
      </Txt>
      <Txt mono color={colors.foreground} style={line} numberOfLines={1}>
        {span('VITE v8.0.1 ', colors.green)}ready in 412 ms
      </Txt>
      <Txt mono color={colors.foreground} style={line} numberOfLines={1}>
        {span('✓ 85 passed ', colors.green)}
        {span('△ 2 warnings ', colors.yellow)}
        {span('✗ 0 failed', colors.red)}
      </Txt>
    </View>
  )
}

const CODE: [number, [string, keyof Palette['syntax']][]][] = [
  [
    1,
    [
      ['function ', 'keyword'],
      ['formatUser', 'function'],
      ['(user) {', 'text']
    ]
  ],
  [
    2,
    [
      ['  return ', 'keyword'],
      ['`${user.name} <${user.email}>`', 'string']
    ]
  ],
  [3, [['}', 'text']]]
]

function CodePreview() {
  const theme = useTheme()
  return (
    <View style={{ backgroundColor: theme.surfaceCode, paddingVertical: 14, paddingHorizontal: 16 }}>
      {CODE.map(([number, parts]) => (
        <Txt key={number} variant='codeSmall' mono numberOfLines={1}>
          <Txt variant='codeSmall' mono color={theme.syntax.lineNumber}>
            {`${number}  `}
          </Txt>
          {parts.map(([text, role]) => (
            <Txt key={text} variant='codeSmall' mono color={theme.syntax[role]}>
              {text}
            </Txt>
          ))}
        </Txt>
      ))}
    </View>
  )
}

export default function AppearanceScreen() {
  const { t } = useLingui()
  const appearance = useConnection((state) => state.settings.appearance)
  const family = useConnection((state) => state.settings.theme)
  const textSize = useConnection((state) => state.settings.textSize)
  const terminalFontSize = useConnection((state) => state.settings.terminalFontSize)
  const light = paletteFor(family, 'light')
  const dark = paletteFor(family, 'dark')
  const schemes: { value: Appearance; label: string }[] = [
    { value: 'system', label: t`System` },
    { value: 'light', label: t`Light` },
    { value: 'dark', label: t`Dark` }
  ]

  return (
    <SettingsPage title={t`Appearance`}>
      <SectionHeader title={t`Color scheme`} />
      <View style={{ flexDirection: 'row', gap: 10, marginHorizontal: 17 }}>
        {schemes.map((scheme) => (
          <SchemeTile
            key={scheme.value}
            label={scheme.label}
            value={scheme.value}
            selected={appearance === scheme.value}
            light={light}
            dark={dark}
          />
        ))}
      </View>

      <SectionHeader title={t`Themes`} />
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          rowGap: 10,
          marginHorizontal: 17
        }}
      >
        {THEME_FAMILIES.map((option) => (
          <ThemeCard key={option.id} id={option.id} label={option.label} selected={family === option.id} />
        ))}
      </View>

      <SectionHeader title={t`Text`} />
      <GroupCard>
        <View style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 6 }}>
          <Txt>{t`The quick brown fox jumps over the lazy dog.`}</Txt>
          <Txt variant='meta' tone='secondary'>
            {t`Messages, labels and headings scale with this size.`}
          </Txt>
        </View>
        <Rule />
        <SliderRow
          label={t`Text size`}
          value={textSize}
          min={TEXT_SIZE.min}
          max={TEXT_SIZE.max}
          onChange={(value) => setSettings({ textSize: value })}
        />
      </GroupCard>

      <SectionHeader title={t`Terminal`} />
      <GroupCard>
        <TerminalPreview size={terminalFontSize ?? TERMINAL_FONT_SIZE.default} />
        <Rule />
        <SwitchRow
          icon='terminal'
          label={t`Custom font size`}
          value={terminalFontSize !== null}
          onChange={(on) => setSettings({ terminalFontSize: on ? TERMINAL_FONT_SIZE.default : null })}
        />
        {terminalFontSize !== null ? (
          <>
            <Rule />
            <SliderRow
              label={t`Font size`}
              value={terminalFontSize}
              min={TERMINAL_FONT_SIZE.min}
              max={TERMINAL_FONT_SIZE.max}
              onChange={(value) => setSettings({ terminalFontSize: value })}
            />
          </>
        ) : null}
      </GroupCard>

      <SectionHeader title={t`Code and diffs`} />
      <GroupCard>
        <CodePreview />
      </GroupCard>
    </SettingsPage>
  )
}
