import type { SnoozeOption, ThreadSummary } from '@mood-code/protocol'
import { Alert } from 'react-native'

import { errorMessage, request } from '@/connection/session'
import { showActions } from '@/lib/action-sheet'
import { useThreads } from '@/stores/threads'

async function run(action: () => Promise<unknown>) {
  try {
    await action()
  } catch (error) {
    Alert.alert('That did not work', errorMessage(error))
  }
}

export function settle(thread: ThreadSummary, settled: boolean) {
  return run(() => request({ type: 'settle', threadId: thread.id, settled }))
}

export function wake(thread: ThreadSummary) {
  return run(() => request({ type: 'snooze', threadId: thread.id, until: null }))
}

// Each option's `until` is absolute, so the menu is fetched when it opens rather than reused from connect time.
export async function chooseSnooze(thread: ThreadSummary) {
  let options: Array<SnoozeOption>
  try {
    options = (await request({ type: 'getSnoozeOptions' })).options
  } catch (error) {
    Alert.alert('That did not work', errorMessage(error))
    return
  }
  useThreads.setState({ snoozeOptions: options })
  if (options.length === 0) {
    Alert.alert('Snooze', 'The desktop has no snooze options set.')
    return
  }
  showActions(
    'Snooze until',
    options.map((option) => ({
      label: option.label,
      onPress: () => void run(() => request({ type: 'snooze', threadId: thread.id, until: option.until }))
    })),
    thread.title
  )
}
