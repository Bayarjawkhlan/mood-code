import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import { CAPABILITY_JOBS, CAPABILITY_UNREAD, type SnoozeOption, type ThreadSummary } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router } from 'expo-router'

import { errorMessage, request } from '@/connection/session'
import { chatTitle } from '@/features/bots/labels'
import { makeJobOfThread } from '@/features/jobs/actions'
import { canMakeJob } from '@/features/jobs/board'
import { showActions } from '@/lib/action-sheet'
import { openJob, openThread } from '@/lib/open-thread'
import { i18n } from '@/locales/i18n'
import { dismissAlert, showToast } from '@/stores/alerts'
import { useConnection } from '@/stores/connection'
import { jobOfThread } from '@/stores/jobs'
import { patchThread, upsertThread, useThreads } from '@/stores/threads'

const PROGRESS_AFTER_MS = 600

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

export async function renameThread(threadId: string, title: string) {
  return run(async () => {
    const renamed = await request({ type: 'renameThread', threadId, title })
    patchThread(threadId, { title: renamed.title })
  })
}

export async function pin(thread: ThreadSummary, pinned: boolean) {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  patchThread(thread.id, { pinned })
  if (!(await run(() => request({ type: 'pinThread', threadId: thread.id, pinned }))))
    patchThread(thread.id, { pinned: thread.pinned })
}

// A fork or a restore usually takes a moment, but on a large repository it can take most of a minute.
export async function withProgress<T>(title: string, message: string, action: Promise<T>) {
  let shown: number | null = null
  const timer = setTimeout(() => {
    shown = showToast('working', title, message)
  }, PROGRESS_AFTER_MS)
  try {
    return await action
  } finally {
    clearTimeout(timer)
    if (shown !== null) dismissAlert(shown)
  }
}

export async function fork(thread: ThreadSummary, itemId: string | null, open: (threadId: string) => void) {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  await run(async () => {
    const { threadId } = await withProgress(
      i18n._(msg`Forking the thread…`),
      thread.title,
      request({ type: 'forkThread', threadId: thread.id, ...(itemId === null ? {} : { itemId }) })
    )
    open(threadId)
  })
}

export function openRename(threadId: string) {
  router.push({ pathname: '/thread/[threadId]/rename', params: { threadId } })
}

export function showRowActions(thread: ThreadSummary, open: (threadId: string) => void = openThread) {
  const { actions } = thread
  const job = jobOfThread(thread.id)
  const hasJobs = useConnection.getState().hello?.capabilities.includes(CAPABILITY_JOBS) === true
  showActions(
    chatTitle((descriptor) => i18n._(descriptor), thread),
    [
      ...(actions?.rename ? [{ label: i18n._(msg`Rename`), onPress: () => openRename(thread.id) }] : []),
      ...(actions?.pin
        ? [
            {
              label: thread.pinned ? i18n._(msg`Unpin`) : i18n._(msg`Pin`),
              onPress: () => void pin(thread, !thread.pinned)
            }
          ]
        : []),
      ...(actions?.fork ? [{ label: i18n._(msg`Fork`), onPress: () => void fork(thread, null, open) }] : []),
      ...(job
        ? [{ label: i18n._(msg`Open its job`), onPress: () => openJob(job.id) }]
        : hasJobs && canMakeJob(thread)
          ? [{ label: i18n._(msg`Make a job`), onPress: () => void makeJobOfThread(thread.id) }]
          : []),
      thread.unread
        ? { label: i18n._(msg`Mark as read`), onPress: () => void markUnread(thread, false) }
        : { label: i18n._(msg`Mark as unread`), onPress: () => void markUnread(thread, true) }
    ]
  )
}
