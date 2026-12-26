import type { ReactNode } from 'react'

import { Alert } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import { type AutomationDetail, CAPABILITY_AUTOMATIONS, type ScheduleView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'

import { errorMessage } from '@/connection/session'
import {
  deleteAutomation,
  duplicateAutomation,
  loadAutomation,
  setSuggests,
  testSaved
} from '@/features/automations/actions'
import { runNow, setEnabled } from '@/features/schedules/actions'
import { useCapability, useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

import { scheduleActions } from './utils'

export function openEditor(scheduleId: string) {
  router.push({ pathname: '/automation-editor', params: { scheduleId } })
}

type Props = {
  schedule: ScheduleView
  detail?: AutomationDetail
  onDeleted?: () => void
  children: ReactNode
}

export function ScheduleMenu({ schedule, detail, onDeleted, children }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const canEdit = useCapability(CAPABILITY_AUTOMATIONS)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const attributes = { disabled: !connected }
  const [run, toggle] = scheduleActions(schedule)
  const actions: MenuAction[] = [
    {
      id: 'runNow',
      title: t`Run now`,
      image: 'play',
      attributes: { disabled: !connected || run?.disabled === true }
    },
    {
      id: 'toggle',
      title: toggle?.action === 'pause' ? t`Pause` : t`Resume`,
      image: toggle?.action === 'pause' ? 'pause' : 'play.circle',
      attributes
    },
    ...(canEdit
      ? [
          { id: 'edit', title: t`Edit`, image: 'pencil' as const, attributes },
          { id: 'test', title: t`Test run`, image: 'checkmark.circle' as const, attributes },
          { id: 'duplicate', title: t`Duplicate`, image: 'plus.square.on.square' as const, attributes },
          ...(detail
            ? [
                {
                  id: 'suggests',
                  title: t`Suggest improvements after a run`,
                  image: 'lightbulb' as const,
                  state: detail.suggestsImprovements ? ('on' as const) : ('off' as const),
                  attributes
                }
              ]
            : []),
          {
            id: 'delete',
            title: t`Delete`,
            image: 'trash' as const,
            attributes: { ...attributes, destructive: true }
          }
        ]
      : [])
  ]

  // The row knows only the list's part of it, so its question and its version are read first.
  const withDetail = async (failedTitle: string, act: (detail: AutomationDetail) => Promise<unknown>) => {
    let current: AutomationDetail
    try {
      current = await loadAutomation(schedule.id)
    } catch (error) {
      Alert.alert(failedTitle, errorMessage(error))
      return
    }
    await act(current)
  }

  const choose = async (id: string) => {
    void Haptics.selectionAsync()
    switch (id) {
      case 'runNow':
        return runNow(schedule)
      case 'toggle':
        return setEnabled(schedule, !schedule.enabled)
      case 'edit':
        return openEditor(schedule.id)
      case 'test':
        return withDetail(t`Could not start the test run`, testSaved)
      case 'duplicate': {
        const copy = await duplicateAutomation(schedule.id)
        if (copy !== null) openEditor(copy)
        return
      }
      case 'suggests':
        return setSuggests(schedule.id, detail?.suggestsImprovements !== true)
      case 'delete':
        return withDetail(t`Could not delete the automation`, async (current) => {
          if (await deleteAutomation(current)) onDeleted?.()
        })
    }
  }

  return (
    <MenuView
      title={schedule.name}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => void choose(nativeEvent.event)}
    >
      {children}
    </MenuView>
  )
}
