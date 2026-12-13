import type { ReactNode } from 'react'

import { Alert } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { ScheduleView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'

import { errorMessage, request } from '@/connection/session'
import { i18n } from '@/locales/i18n'
import { patchSchedule } from '@/stores/schedules'
import { useTheme } from '@/theme/use-theme'

import { type ScheduleAction, scheduleActions } from './utils'

const LABELS = { runNow: msg`Run now`, pause: msg`Pause`, resume: msg`Resume` } as const

const ICONS = { runNow: 'play', pause: 'pause', resume: 'play.circle' } as const

async function runNow(schedule: ScheduleView) {
  try {
    const { threadId } = await request({ type: 'runSchedule', scheduleId: schedule.id })
    if (threadId) router.push({ pathname: '/thread/[threadId]', params: { threadId } })
  } catch (error) {
    Alert.alert(i18n._(msg`Could not run the automation`), errorMessage(error))
  }
}

// The switch shows at once; the desktop's schedulesChanged confirms it, a failure puts it back.
async function setEnabled(schedule: ScheduleView, enabled: boolean) {
  patchSchedule(schedule.id, { enabled })
  try {
    await request({ type: 'setScheduleEnabled', scheduleId: schedule.id, enabled })
  } catch (error) {
    patchSchedule(schedule.id, { enabled: schedule.enabled })
    Alert.alert(i18n._(msg`Could not change the automation`), errorMessage(error))
  }
}

function runScheduleAction(schedule: ScheduleView, action: ScheduleAction) {
  void Haptics.selectionAsync()
  switch (action) {
    case 'runNow':
      return runNow(schedule)
    case 'pause':
      return setEnabled(schedule, false)
    case 'resume':
      return setEnabled(schedule, true)
  }
}

type Props = { schedule: ScheduleView; children: ReactNode }

export function ScheduleMenu({ schedule, children }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const actions: MenuAction[] = scheduleActions(schedule).map(({ action, disabled }) => ({
    id: action,
    title: t(LABELS[action]),
    image: ICONS[action],
    attributes: { disabled }
  }))
  return (
    <MenuView
      title={schedule.name}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => {
        const picked = scheduleActions(schedule).find(({ action }) => action === nativeEvent.event)
        if (picked && !picked.disabled) void runScheduleAction(schedule, picked.action)
      }}
    >
      {children}
    </MenuView>
  )
}
