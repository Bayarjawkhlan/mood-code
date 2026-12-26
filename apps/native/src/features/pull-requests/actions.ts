import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { MergeMethod, PullRequestAction } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { showActions } from '@/lib/action-sheet'
import { i18n } from '@/locales/i18n'
import { setPullRequestDetail, usePullRequests } from '@/stores/pull-requests'

export const MERGE_LABELS = {
  squash: msg`Squash and merge`,
  merge: msg`Create a merge commit`,
  rebase: msg`Rebase and merge`
} as const satisfies Record<MergeMethod, unknown>

// gh can take a while to merge; the desktop gives it three minutes.
const ACTION_TIMEOUT_MS = 190_000

export async function loadPullRequest(repo: string, number: number) {
  const result = await request({ type: 'getPullRequest', repo, number })
  setPullRequestDetail(result.pullRequest)
  return result.pullRequest
}

export async function actOnPullRequest(repo: string, number: number, action: PullRequestAction) {
  try {
    await request({ type: 'actOnPullRequest', repo, number, action }, ACTION_TIMEOUT_MS)
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    // The list's state and review icons are stale after any action, so the next visit reloads it.
    usePullRequests.setState((state) => (state.list ? { list: { ...state.list, fetchedAt: 0 } } : state))
    await loadPullRequest(repo, number).catch(() => undefined)
    return true
  } catch (error) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
    Alert.alert(i18n._(msg`GitHub did not take that`), errorMessage(error))
    return false
  }
}

export function confirmMerge(repo: string, number: number, method: MergeMethod, deleteBranch: boolean) {
  const label = i18n._(MERGE_LABELS[method])
  const merge = async () => {
    if (!(await confirmIdentity(i18n._(msg`Merge #${number}`)))) return
    await actOnPullRequest(repo, number, { type: 'merge', method, deleteBranch })
  }
  showActions(
    i18n._(msg`Merge #${number}?`),
    [{ label, onPress: () => void merge() }],
    deleteBranch ? i18n._(msg`The branch is deleted after the merge.`) : undefined
  )
}

export function confirmApprove(repo: string, number: number) {
  showActions(i18n._(msg`Approve #${number}?`), [
    { label: i18n._(msg`Approve`), onPress: () => void actOnPullRequest(repo, number, { type: 'approve', body: '' }) }
  ])
}
