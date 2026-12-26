import { useEffect, useState } from 'react'

import { Alert } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_RUNS_ON, type EnvironmentChoice, type ThreadSummary } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { Icon } from '@/components/icon'
import { MenuLabel } from '@/components/menu-label'
import { errorMessage, request } from '@/connection/session'
import { useCapability, useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const LOCAL = 'local'

type Props = { thread: ThreadSummary; running: boolean }

// Where the desktop runs this thread's next turns: itself or one of its environments.
export function EnvironmentMenu({ thread, running }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const canChoose = useCapability(CAPABILITY_RUNS_ON)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [choices, setChoices] = useState<EnvironmentChoice[]>([])

  useEffect(() => {
    if (!canChoose || !connected) return
    let live = true
    request({ type: 'listEnvironments' })
      .then((result) => {
        if (live) setChoices(result.environments)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [canChoose, connected])

  if (!canChoose || thread.environmentName || thread.projectId === null || choices.length < 2) return null

  const current = thread.runsOn?.environmentId ?? null
  const name = thread.runsOn?.name ?? choices.find((choice) => choice.environmentId === null)?.name ?? t`This computer`

  const actions: MenuAction[] = choices.map((choice) => {
    const title = choice.name || t`This computer`
    const reason = choice.connected ? t`needs SSH for now` : t`offline`
    return {
      id: choice.environmentId ?? LOCAL,
      title: choice.canRun ? title : t`${title} · ${reason}`,
      attributes: { disabled: running || !choice.canRun },
      state: choice.environmentId === current ? 'on' : 'off'
    }
  })

  const choose = async (event: string) => {
    const environmentId = event === LOCAL ? null : event
    if (environmentId === current) return
    void Haptics.selectionAsync()
    try {
      await request({ type: 'setRunsOn', threadId: thread.id, environmentId })
    } catch (error) {
      Alert.alert(t`Could not change where it runs`, errorMessage(error))
    }
  }

  return (
    <MenuView
      title={running ? t`Change it after this turn` : t`Run the agent on`}
      actions={actions}
      onPressAction={({ nativeEvent }) => void choose(nativeEvent.event)}
      colorScheme={theme.scheme}
    >
      <MenuLabel
        leading={<Icon name='desktop' size={13} color={theme.textSecondary} />}
        text={name}
        accessibilityLabel={t`Runs on`}
      />
    </MenuView>
  )
}
