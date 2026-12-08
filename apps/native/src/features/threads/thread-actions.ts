import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import { CAPABILITY_UNREAD, type SnoozeOption, type ThreadSummary } from '@mood-code/protocol'

import { errorMessage, request } from '@/connection/session'
import { i18n } from '@/locales/i18n'
import { useConnection } from '@/stores/connection'
import { patchThread, upsertThread, useThreads } from '@/stores/threads'

async function run(action: () => Promise<unknown>) {
  try {
    await action()
    return true
  } catch (error) {
    Alert.alert(i18n._(msg`That did not work`), errorMessage(error))
    return false
  }
}

function confirmed(title: string) {
  return new Promise<boolean>((resolve) => {
    Alert.alert(
      i18n._(msg`Settle this thread?`),
      title,
      [
        { text: i18n._(msg`Cancel`), style: 'cancel', onPress: () => resolve(false) },
        { text: i18n._(msg`Settle`), onPress: () => resolve(true) }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })
}

// Settling moves the row into the Settled section at once; the desktop's update confirms it, a failure puts it back.
export async function settle(thread: ThreadSummary, settled: boolean) {
  if (settled && useConnection.getState().settings.confirmSettle && !(await confirmed(thread.title))) return
  const optimistic = settled ? { ...thread, settledAt: Date.now() } : null
  if (optimistic) upsertThread(optimistic)
  const done = await run(() => request({ type: 'settle', threadId: thread.id, settled }))
  if (!done && optimistic && useThreads.getState().threads[thread.id] === optimistic) upsertThread(thread)
}

export function wake(thread: ThreadSummary) {
  return run(() => request({ type: 'snooze', threadId: thread.id, until: null }))
}

export function snooze(thread: ThreadSummary, option: SnoozeOption) {
  return run(() => request({ type: 'snooze', threadId: thread.id, until: option.until }))
}

// Each option's `until` is absolute, so the menu's options are fetched again whenever a row's actions open.
export async function refreshSnoozeOptions() {
  try {
    const { options } = await request({ type: 'getSnoozeOptions' })
    useThreads.setState({ snoozeOptions: options })
  } catch {
    // The menu keeps the options fetched at connect time.
  }
}

const desktopKeepsUnread = () => useConnection.getState().hello?.capabilities.includes(CAPABILITY_UNREAD) ?? false

// A desktop without `unread.v1` never hears the mark, so it stays on this phone until the desktop's next update.
export async function markUnread(thread: ThreadSummary, unread: boolean) {
  patchThread(thread.id, { unread })
  if (!desktopKeepsUnread()) return
  const done = await run(() => request({ type: 'markUnread', threadId: thread.id, unread }))
  if (!done) patchThread(thread.id, { unread: thread.unread })
}

export function markOpenedRead(threadId: string) {
  patchThread(threadId, { unread: false })
  if (desktopKeepsUnread()) void request({ type: 'markUnread', threadId, unread: false }).catch(() => undefined)
}
