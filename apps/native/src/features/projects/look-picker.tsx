import type { ReactNode } from 'react'

import { Pressable, View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { PROJECT_COLORS, PROJECT_ICONS, type ProjectView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Icon } from '@/components/icon'
import { PROJECT_ICON_NAMES, ProjectIcon } from '@/components/project-icon'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const COLOR_NAMES: Record<(typeof PROJECT_COLORS)[number], MessageDescriptor> = {
  red: msg`Red`,
  orange: msg`Orange`,
  yellow: msg`Yellow`,
  green: msg`Green`,
  teal: msg`Teal`,
  sky: msg`Sky blue`,
  blue: msg`Blue`,
  indigo: msg`Indigo`,
  violet: msg`Violet`,
  fuchsia: msg`Fuchsia`,
  pink: msg`Pink`,
  slate: msg`Slate`
}

const ICON_NAMES: Record<(typeof PROJECT_ICONS)[number], MessageDescriptor> = {
  folder: msg`Folder`,
  code: msg`Code`,
  globe: msg`Globe`,
  phone: msg`Phone`,
  server: msg`Server`,
  database: msg`Database`,
  terminal: msg`Terminal`,
  bot: msg`Bot`,
  package: msg`Package`,
  rocket: msg`Rocket`,
  palette: msg`Palette`,
  book: msg`Book`,
  game: msg`Game`,
  shop: msg`Shop`,
  lab: msg`Lab`,
  tool: msg`Tool`
}

type SwatchProps = { label: string; selected: boolean; onPress: () => void; children: ReactNode }

function Swatch({ label, selected, onPress, children }: SwatchProps) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={() => {
        if (selected) return
        void Haptics.selectionAsync()
        onPress()
      }}
      accessibilityRole='radio'
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      style={({ pressed }) => ({
        width: '16.66%',
        height: 48,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1
      })}
    >
      <View
        style={{
          width: 40,
          height: 40,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: RADIUS + 4,
          borderWidth: 2,
          borderColor: selected ? theme.text : 'transparent'
        }}
      >
        {children}
      </View>
    </Pressable>
  )
}

type Props = { project: ProjectView; onColor: (color: string) => void; onIcon: (icon: string | null) => void }

export function LookPicker({ project, onColor, onIcon }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const { color, shortName, icon, pictureId } = project
  const look = { color, shortName }
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 8 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {PROJECT_COLORS.map((id) => (
          <Swatch key={id} label={t(COLOR_NAMES[id])} selected={color === id} onPress={() => onColor(id)}>
            <ProjectIcon project={{ color: id, shortName: '' }} size={30} />
          </Swatch>
        ))}
      </View>
      <View style={{ height: 0.5, marginVertical: 8, marginHorizontal: 6, backgroundColor: theme.separator }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Swatch
          label={t`Letters`}
          selected={icon === undefined && pictureId === undefined}
          onPress={() => onIcon(null)}
        >
          <ProjectIcon project={look} size={30} />
        </Swatch>
        {pictureId === undefined ? null : (
          <Swatch label={t`Its picture`} selected onPress={() => undefined}>
            <ProjectIcon project={project} size={30} />
          </Swatch>
        )}
        {PROJECT_ICONS.map((id) => {
          const name = PROJECT_ICON_NAMES[id]
          return name === undefined ? null : (
            <Swatch
              key={id}
              label={t(ICON_NAMES[id])}
              selected={icon === id && pictureId === undefined}
              onPress={() => onIcon(id)}
            >
              <Icon name={name} size={20} color={theme.text} />
            </Swatch>
          )
        })}
      </View>
    </View>
  )
}
