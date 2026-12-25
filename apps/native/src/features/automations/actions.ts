import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { AutomationDetail, AutomationDraft } from '@mood-code/protocol'
import { RequestError } from '@mood-code/protocol/client'
import * as Haptics from 'expo-haptics'

import { SLOW_TIMEOUT_MS, requestOnce } from '@/connection/once'
import { errorMessage, isUnanswered, request } from '@/connection/session'
import { refreshSchedules } from '@/connection/sync'
import { isEqual, rebase } from '@/features/automations/draft'
import { accessLabel } from '@/features/bots/labels'
import { tellFailure } from '@/features/looks/tell-failure'
import { confirmFullAccess } from '@/features/security/confirm-full-access'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { setAutomationDetail, useSchedules } from '@/stores/schedules'

export type Saved = { scheduleId: string; version: string }

export async function loadAutomation(scheduleId: string): Promise<AutomationDetail> {
  const { automation } = await request({ type: 'getAutomation', scheduleId })
  setAutomationDetail(automation)
  return automation
}

const translate: Parameters<typeof accessLabel>[0] = (descriptor) => i18n._(descriptor)

function asked(title: string, message: string, yes: string, destructive = false) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      title,
      message,
      [
        { text: i18n._(msg`Cancel`), style: 'cancel', onPress: () => resolve(false) },
        { text: yes, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}

export async function createAutomation(draft: AutomationDraft, templateId: string | undefined) {
  try {
    const { scheduleId } = await requestOnce({
      type: 'createAutomation',
      draft,
      ...(templateId !== undefined && { templateId })
    })
    return scheduleId
  } catch (error) {
    await tellFailure(i18n._(msg`Could not create the automation`), error, refreshSchedules)
    return null
  }
}

type SaveOutcome =
  | { type: 'saved' }
  | { type: 'failed' }
  | { type: 'changed'; draft: AutomationDraft; base: AutomationDraft; version: string }

export async function saveAutomation(
  saved: Saved,
  base: AutomationDraft,
  draft: AutomationDraft
): Promise<SaveOutcome> {
  const { scheduleId, version } = saved
  const failedTitle = i18n._(msg`Could not save the automation`)
  try {
    await request({ type: 'saveAutomation', scheduleId, version, draft }, SLOW_TIMEOUT_MS)
    void loadAutomation(scheduleId).catch(() => undefined)
    return { type: 'saved' }
  } catch (error) {
    const isStale = error instanceof RequestError && error.code === 'invalidState'
    if (isStale || isUnanswered(error)) {
      const now = await loadAutomation(scheduleId).catch(() => null)
      if (now && now.version !== version) {
        // The answer was lost and not the save, or somebody made the same change.
        if (isEqual(now.draft, draft)) return { type: 'saved' }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
        return { type: 'changed', draft: rebase(base, draft, now.draft), base: now.draft, version: now.version }
      }
    }
    await tellFailure(failedTitle, error, refreshSchedules)
    return { type: 'failed' }
  }
}

// The latest event of a trigger that waits for GitHub makes a better test than none.
const githubTriggerOf = (draft: AutomationDraft) =>
  draft.triggers.find(({ id, when }) => id !== undefined && when.type === 'github' && when.repos.length > 0)?.id

export async function testAutomation(saved: Saved | null, draft: AutomationDraft, templateId: string | undefined) {
  const access = accessLabel(translate, draft.access)
  const isSure = await asked(
    i18n._(msg`Start a test run?`),
    saved === null
      ? i18n._(msg`It runs on the computer now, with the access “${access}”. The automation is added too, paused.`)
      : i18n._(msg`It runs on the computer now, with the access “${access}”. Your changes are tried, not saved.`),
    i18n._(msg`Start the test`)
  )
  if (!isSure) return null
  const triggerId = githubTriggerOf(draft)
  try {
    const { scheduleId, sample } = await requestOnce({
      type: 'testAutomation',
      draft,
      ...(saved !== null && { scheduleId: saved.scheduleId }),
      ...(saved === null && templateId !== undefined && { templateId }),
      ...(triggerId !== undefined && { triggerId })
    })
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    const automation = await loadAutomation(scheduleId)
    return { saved: { scheduleId, version: automation.version }, base: automation.draft, sample }
  } catch (error) {
    await tellFailure(i18n._(msg`Could not start the test run`), error, refreshSchedules)
    return null
  }
}

export async function testSaved({ schedule, version, draft }: AutomationDetail) {
  if (await testAutomation({ scheduleId: schedule.id, version }, draft, undefined))
    showToast('success', i18n._(msg`The test run has begun`), schedule.name)
}

export async function duplicateAutomation(scheduleId: string) {
  try {
    const copy = await requestOnce({ type: 'duplicateAutomation', scheduleId })
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    return copy.scheduleId
  } catch (error) {
    await tellFailure(i18n._(msg`Could not duplicate the automation`), error, refreshSchedules)
    return null
  }
}

export async function deleteAutomation({ schedule, deleteText }: AutomationDetail) {
  const { name } = schedule
  if (!(await asked(i18n._(msg`Delete “${name}”?`), deleteText, i18n._(msg`Delete`), true))) return false
  try {
    await request({ type: 'deleteAutomation', scheduleId: schedule.id })
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    return true
  } catch (error) {
    await tellFailure(i18n._(msg`Could not delete the automation`), error, refreshSchedules)
    return false
  }
}

export async function setAllPaused(paused: boolean) {
  const before = useSchedules.getState().allPaused
  useSchedules.setState({ allPaused: paused })
  try {
    await request({ type: 'setSchedulesPaused', paused })
  } catch (error) {
    useSchedules.setState({ allPaused: before })
    await tellFailure(i18n._(msg`Could not change the automations`), error, refreshSchedules)
  }
}

export async function setSuggests(scheduleId: string, suggests: boolean) {
  const { details } = useSchedules.getState()
  const detail = details[scheduleId]
  if (detail) setAutomationDetail({ ...detail, suggestsImprovements: suggests })
  try {
    await request({ type: 'setAutomationSuggests', scheduleId, suggests })
  } catch (error) {
    if (detail) setAutomationDetail(detail)
    Alert.alert(i18n._(msg`Could not change the automation`), errorMessage(error))
  }
}

// Turning on one that has full access gives it that access, as it does for a bot's trigger.
export function confirmTurnOn(name: string) {
  return confirmFullAccess(
    i18n._(msg`Turn on “${name}”?`),
    i18n._(
      msg`It has full access: its agent runs commands and changes files without asking, also while nobody is there.`
    ),
    i18n._(msg`Turn on`)
  )
}
