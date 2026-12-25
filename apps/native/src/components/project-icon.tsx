import { Image, View } from 'react-native'

import type { ProjectView } from '@mood-code/protocol'

import { Icon, type IconName } from '@/components/icon'
import { Txt } from '@/components/text'
import { useProjectPictures } from '@/stores/project-pictures'
import { RADIUS } from '@/theme/identity'
import { PROJECT_COLORS } from '@/theme/palette'
import { useTheme } from '@/theme/use-theme'

export const PROJECT_ICON_NAMES: Record<string, IconName> = {
  folder: 'folder',
  code: 'code',
  globe: 'globe',
  phone: 'phone',
  server: 'server',
  database: 'database',
  terminal: 'terminal',
  bot: 'bot',
  package: 'package',
  rocket: 'rocket',
  palette: 'palette',
  book: 'skill',
  game: 'game',
  shop: 'shop',
  lab: 'lab',
  tool: 'tool'
}

type Props = {
  project: Pick<ProjectView, 'color' | 'shortName' | 'icon' | 'pictureId'> | undefined | null
  size?: number
}

export function ProjectIcon({ project, size = 16 }: Props) {
  const theme = useTheme()
  const picture = useProjectPictures((state) => (project?.pictureId ? state[project.pictureId] : undefined))
  if (!project) return <Icon name='folderFill' size={size} color={theme.chevron} />
  if (picture)
    return (
      <Image
        source={{ uri: picture }}
        resizeMode='contain'
        style={{ width: size, height: size, borderRadius: RADIUS }}
      />
    )
  const colors = PROJECT_COLORS[project.color] ?? PROJECT_COLORS.slate
  const background = theme.scheme === 'dark' ? colors?.dark : colors?.light
  const letters = project.shortName.slice(0, 2).toUpperCase()
  const icon = project.icon === undefined ? undefined : PROJECT_ICON_NAMES[project.icon]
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
      {icon ? (
        <Icon name={icon} size={size * 0.62} color='#FFFFFF' weight='semibold' />
      ) : (
        <Txt
          weight='semibold'
          color='#FFFFFF'
          allowFontScaling={false}
          style={{ fontSize: size * (letters.length > 1 ? 0.42 : 0.56), lineHeight: size * 0.6, letterSpacing: -0.2 }}
        >
          {letters}
        </Txt>
      )}
    </View>
  )
}
