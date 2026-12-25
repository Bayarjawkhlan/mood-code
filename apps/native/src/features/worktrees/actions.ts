import { Alert } from 'react-native'

import { msg, plural } from '@lingui/core/macro'
import type { WorktreeRef } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { request } from '@/connection/session'
import { tellFailure } from '@/features/looks/tell-failure'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { EVERY_PROJECT, setWorktrees, useWorktrees } from '@/stores/worktrees'

// Measuring takes long, so the list comes first and the sizes follow.
export async function loadWorktrees(scope: string) {
  const command = { type: 'listWorktrees' as const, ...(scope !== EVERY_PROJECT && { projectId: scope }) }
  const { worktrees, removed } = await request(command, SLOW_TIMEOUT_MS)
  setWorktrees(scope, worktrees, removed)
  if (worktrees.length === 0) return
  const measured = await request({ ...command, withSize: true }, SLOW_TIMEOUT_MS).catch(() => null)
  if (measured) setWorktrees(scope, measured.worktrees, measured.removed)
}

export async function reloadWorktrees() {
  const scopes = Object.keys(useWorktrees.getState().lists)
  await Promise.all(scopes.map((scope) => loadWorktrees(scope).catch(() => undefined)))
}

export async function keepWorktree(worktree: WorktreeRef, keep: boolean) {
  void Haptics.selectionAsync()
  try {
    await request({ type: 'keepWorktree', worktree, keep })
    await reloadWorktrees()
    return true
  } catch (error) {
    await tellFailure(i18n._(msg`Could not change the worktree`), error, reloadWorktrees)
    return false
  }
}

export async function bringBack(threadId: string) {
  try {
    const { notice } = await request({ type: 'bringBackWorktree', threadId }, SLOW_TIMEOUT_MS)
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    if (notice === null) showToast('success', i18n._(msg`The worktree is back`), '')
    else Alert.alert(i18n._(msg`The worktree is back`), notice)
    void reloadWorktrees()
    return true
  } catch (error) {
    await tellFailure(i18n._(msg`Could not bring the worktree back`), error, reloadWorktrees)
    return false
  }
}

const askMergeIntoParent = () =>
  new Promise<boolean>((resolve) => {
    Alert.alert(
      i18n._(msg`Merge into parent?`),
      i18n._(
        msg`What this sub-thread changed goes into the folder of the thread above it, as changes without a commit. Its worktree stays.`
      ),
      [
        { text: i18n._(msg`Cancel`), style: 'cancel', onPress: () => resolve(false) },
        { text: i18n._(msg`Merge`), onPress: () => resolve(true) }
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  })

export async function mergeIntoParent(threadId: string) {
  if (!(await askMergeIntoParent())) return false
  try {
    const { files } = await request({ type: 'mergeIntoParent', threadId }, SLOW_TIMEOUT_MS)
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    showToast(
      'success',
      i18n._(msg`Merged into parent`),
      i18n._(msg`${plural(files, { one: '# file changed there', other: '# files changed there' })}`)
    )
    void reloadWorktrees()
    return true
  } catch (error) {
    await tellFailure(i18n._(msg`Could not merge into parent`), error, reloadWorktrees)
    return false
  }
}
