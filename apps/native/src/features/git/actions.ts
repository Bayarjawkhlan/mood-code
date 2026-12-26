import { msg } from '@lingui/core/macro'
import type { ChangeScope, GitCommitPlan, GitPushView, GitStatusView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'

import { errorMessage, request } from '@/connection/session'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { showActions } from '@/lib/action-sheet'
import { i18n } from '@/locales/i18n'
import { showToast } from '@/stores/alerts'
import { setChanges } from '@/stores/changes'
import { setGitStatus } from '@/stores/git'

import { parsePullRequestUrl } from './utils'

// The desktop allows a commit, push and pull request seven minutes in one reply.
const LONG_TIMEOUT_MS = 7.5 * 60 * 1000

export async function loadGitStatus(threadId: string) {
  try {
    const { status } = await request({ type: 'gitStatus', threadId })
    setGitStatus(threadId, status)
    return status
  } catch {
    return null
  }
}

// Null when it worked; else the desktop's reason, such as a folder that is no git repository.
export async function loadChanges(threadId: string, scope: ChangeScope) {
  try {
    const { changes } = await request({ type: 'getChanges', threadId, scope })
    setChanges(threadId, scope, changes)
    return null
  } catch (error) {
    return errorMessage(error)
  }
}

function failed(title: string, error: unknown) {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
  showToast('failure', title, errorMessage(error))
}

function succeeded(title: string, message: string, push: GitPushView | null) {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
  const pullRequest = push?.pullRequestUrl ? parsePullRequestUrl(push.pullRequestUrl) : null
  showToast('success', title, message, pullRequest ? { pullRequest } : {})
}

function pushedText(push: GitPushView) {
  const target = `${push.remote}/${push.branch}`
  if (push.pullRequestUrl) return i18n._(msg`Pushed to ${target} and opened a pull request. Tap to view it.`)
  return push.setUpstream ? i18n._(msg`Pushed to ${target}, now its upstream.`) : i18n._(msg`Pushed to ${target}.`)
}

export async function commitChanges(threadId: string, message: string, paths: string[] | null, plan: GitCommitPlan) {
  try {
    const result = await request(
      { type: 'gitCommit', threadId, message, plan, ...(paths !== null && { paths }) },
      LONG_TIMEOUT_MS
    )
    const { hash } = result
    const detail = result.push ? pushedText(result.push) : result.summary
    succeeded(i18n._(msg`Committed ${hash}`), detail, result.push)
    return true
  } catch (error) {
    failed(i18n._(msg`Commit failed`), error)
    return false
  } finally {
    await loadGitStatus(threadId)
  }
}

export async function generateCommitMessage(threadId: string) {
  try {
    return (await request({ type: 'gitGenerateMessage', threadId }, LONG_TIMEOUT_MS)).message
  } catch (error) {
    failed(i18n._(msg`Could not write a message`), error)
    return null
  }
}

async function push(threadId: string, createPr: boolean) {
  try {
    const result = await request({ type: 'gitPush', threadId, createPr }, LONG_TIMEOUT_MS)
    succeeded(createPr ? i18n._(msg`Pull request opened`) : i18n._(msg`Pushed`), pushedText(result.push), result.push)
  } catch (error) {
    failed(i18n._(msg`Push failed`), error)
  } finally {
    await loadGitStatus(threadId)
  }
}

export function confirmPush(threadId: string, status: GitStatusView, createPr: boolean) {
  const branch = status.branch
  if (branch === null) {
    showToast('failure', i18n._(msg`Nothing to push`), i18n._(msg`Check out a branch first; HEAD is detached.`))
    return
  }
  const { remote, upstream } = status
  let message: string
  if (upstream !== null) message = i18n._(msg`Pushes ${branch} to ${upstream}. It is never forced.`)
  else if (remote !== null)
    message = i18n._(msg`Pushes ${branch} to ${remote} and sets it as the upstream. It is never forced.`)
  else {
    showToast('failure', i18n._(msg`Nothing to push to`), i18n._(msg`This repository has no remote.`))
    return
  }
  showActions(
    createPr ? i18n._(msg`Push and open a pull request?`) : i18n._(msg`Push ${branch}?`),
    [
      {
        label: createPr ? i18n._(msg`Push & create PR`) : i18n._(msg`Push`),
        onPress: () => void push(threadId, createPr)
      }
    ],
    message
  )
}

async function discard(threadId: string, path: string) {
  if (!(await confirmIdentity(i18n._(msg`Discard changes`)))) return false
  try {
    await request({ type: 'gitDiscard', threadId, path })
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    return true
  } catch (error) {
    failed(i18n._(msg`Could not discard`), error)
    return false
  } finally {
    await loadGitStatus(threadId)
  }
}

export function confirmDiscard(threadId: string, path: string, untracked: boolean, onDone?: () => void) {
  showActions(
    i18n._(msg`Discard changes to ${path}?`),
    [
      {
        label: i18n._(msg`Discard file`),
        destructive: true,
        onPress: () =>
          void discard(threadId, path).then((done) => {
            if (done) onDone?.()
          })
      }
    ],
    untracked
      ? i18n._(msg`The new file moves to the Trash on the computer.`)
      : i18n._(msg`The file goes back to its last committed version. This can’t be undone.`)
  )
}

async function switchTo(threadId: string, branch: string) {
  try {
    await request({ type: 'gitSwitchBranch', threadId, branch })
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    showToast('success', i18n._(msg`Switched branch`), branch)
    return true
  } catch (error) {
    failed(i18n._(msg`Could not switch branch`), error)
    return false
  } finally {
    await loadGitStatus(threadId)
  }
}

export function confirmSwitch(threadId: string, branch: string, onDone?: () => void) {
  showActions(
    i18n._(msg`Switch to ${branch}?`),
    [
      {
        label: i18n._(msg`Switch branch`),
        onPress: () =>
          void switchTo(threadId, branch).then((done) => {
            if (done) onDone?.()
          })
      }
    ],
    i18n._(msg`Uncommitted changes come along. Git refuses if they would be overwritten.`)
  )
}
