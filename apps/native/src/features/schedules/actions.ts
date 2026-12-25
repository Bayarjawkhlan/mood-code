import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import { CAPABILITY_AUTOMATIONS, type ScheduleView } from '@mood-code/protocol'

import { errorMessage, request } from '@/connection/session'
import { confirmTurnOn, loadAutomation } from '@/features/automations/actions'
import { openThread } from '@/lib/open-thread'
import { i18n } from '@/locales/i18n'
import { useConnection } from '@/stores/connection'
import { patchSchedule } from '@/stores/schedules'

export async function runNow(schedule: ScheduleView) {
  try {
    const { threadId } = await request({ type: 'runSchedule', scheduleId: schedule.id })
    if (threadId) openThread(threadId)
  } catch (error) {
    Alert.alert(i18n._(msg`Could not run the automation`), errorMessage(error))
  }
}

const knowsAccess = () => useConnection.getState().hello?.capabilities.includes(CAPABILITY_AUTOMATIONS) === true

// The switch shows at once; the desktop's schedulesChanged confirms it, a failure puts it back.
export async function setEnabled(schedule: ScheduleView, enabled: boolean) {
  try {
    if (enabled && knowsAccess()) {
      const { draft } = await loadAutomation(schedule.id)
      if (draft.access === 'full' && !(await confirmTurnOn(schedule.name))) return
    }
    patchSchedule(schedule.id, { enabled })
    await request({ type: 'setScheduleEnabled', scheduleId: schedule.id, enabled })
  } catch (error) {
    patchSchedule(schedule.id, { enabled: schedule.enabled })
    Alert.alert(i18n._(msg`Could not change the automation`), errorMessage(error))
  }
}
