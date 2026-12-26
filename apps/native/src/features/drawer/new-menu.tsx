import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_AUTOMATIONS, CAPABILITY_PROJECTS, CAPABILITY_SESSIONS } from '@mood-code/protocol'
import { router } from 'expo-router'

import { Icon } from '@/components/icon'
import { useCapability } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function NewMenu({ onLeave }: { onLeave: (go: () => void) => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const canAddProject = useCapability(CAPABILITY_PROJECTS)
  const canAutomate = useCapability(CAPABILITY_AUTOMATIONS)
  const canImport = useCapability(CAPABILITY_SESSIONS)
  const actions: MenuAction[] = [
    ...(canAddProject ? [{ id: 'project', title: t`Add a project`, image: 'folder.badge.plus' as const }] : []),
    ...(canAutomate ? [{ id: 'automation', title: t`New automation`, image: 'clock' as const }] : []),
    ...(canImport ? [{ id: 'session', title: t`Import a session`, image: 'square.and.arrow.down' as const }] : [])
  ]
  if (actions.length === 0) return null
  const choose = (id: string) => {
    if (id === 'project') onLeave(() => router.push('/add-project'))
    if (id === 'automation') onLeave(() => router.push('/automation-editor'))
    if (id === 'session') onLeave(() => router.push('/sessions'))
  }
  return (
    <MenuView
      title={t`New`}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
    >
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={t`New project, automation or session`}
        style={{
          width: 44,
          height: 44,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: RADIUS,
          borderWidth: HAIRLINE,
          borderColor: theme.line2
        }}
      >
        <Icon name='plus' size={17} color={theme.text} weight='semibold' />
      </View>
    </MenuView>
  )
}
