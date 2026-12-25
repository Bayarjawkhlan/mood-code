import { View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { ThreadSummary } from '@mood-code/protocol'

import { GlassCircleFace } from '@/components/glass'
import { fork, openRename, pin } from '@/features/threads/thread-actions'
import { openThread } from '@/lib/open-thread'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

type Props = { thread: ThreadSummary; onTerminals: (() => void) | null }

export function ThreadMenu({ thread, onTerminals }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const allowed = thread.actions
  const attributes = { disabled: !connected }

  const actions: MenuAction[] = [
    ...(onTerminals ? [{ id: 'terminals', title: t`Terminals`, image: 'apple.terminal' as const }] : []),
    ...(allowed?.rename ? [{ id: 'rename', title: t`Rename`, image: 'pencil' as const, attributes }] : []),
    ...(allowed?.pin
      ? [
          {
            id: 'pin',
            title: thread.pinned ? t`Unpin` : t`Pin`,
            image: thread.pinned ? ('pin.slash' as const) : ('pin' as const),
            attributes
          }
        ]
      : []),
    ...(allowed?.fork ? [{ id: 'fork', title: t`Fork thread`, image: 'arrow.branch' as const, attributes }] : [])
  ]
  if (actions.length === 0) return null

  const run = (id: string) => {
    if (id === 'terminals') onTerminals?.()
    if (id === 'rename') openRename(thread.id)
    if (id === 'pin') void pin(thread, !thread.pinned)
    if (id === 'fork') void fork(thread, null, openThread)
  }

  return (
    <MenuView
      title={thread.title}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
    >
      <View accessible accessibilityRole='button' accessibilityLabel={t`Thread actions`}>
        <GlassCircleFace icon='ellipsis' />
      </View>
    </MenuView>
  )
}
