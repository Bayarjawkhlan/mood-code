import { View } from 'react-native'

import type { ProjectView } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { RADIUS } from '@/theme/identity'
import { PROJECT_COLORS } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

export function ProjectIcon({ project, size = 16 }: { project: ProjectView | undefined | null; size?: number }) {
  const theme = useTheme()
  if (!project) return <Icon name='folderFill' size={size} color={theme.chevron} />
  const colors = PROJECT_COLORS[project.color] ?? PROJECT_COLORS.slate
  const background = theme.scheme === 'dark' ? colors?.dark : colors?.light
  const letters = project.shortName.slice(0, 2).toUpperCase()
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: RADIUS,
        backgroundColor: background,
        alignItems: 'center',
        justifyContent: 'center'
      }}
    >
      <Txt
        weight='semibold'
        color='#FFFFFF'
        allowFontScaling={false}
        style={{ fontSize: size * (letters.length > 1 ? 0.42 : 0.56), lineHeight: size * 0.6, letterSpacing: -0.2 }}
      >
        {letters}
      </Txt>
    </View>
  )
}
