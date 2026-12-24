import { t } from '@lingui/core/macro'
import { appendNotice } from '@/features/threads/utils'
import type { SentAnswer, WorkEnd, WorkHold } from '@/lib/ipc'

const holdText = (hold: WorkHold, commitsWork: boolean) => {
  switch (hold.kind) {
    case 'noRecord':
      return t`Mood Code has no note of how this run began, so it left the branch as it is and pushed nothing.`
    case 'startNotPublished':
      return t`The branch of your project that this run started from has commits that are not on GitHub yet, so Mood Code did not push the bot’s branch. The work is still in the worktree.`
    case 'otherCommits':
      return commitsWork
        ? t`The branch has commits that this run did not make, so Mood Code did not push it. The work is still in the worktree.`
        : t`The branch has commits that this run did not make, so Mood Code did not take any commits back.`
    case 'ownersBranch': {
      const { branch } = hold
      return t`The bot switched to ${branch}, a branch that was there before this run. Mood Code left it as it is.`
    }
    case 'runsOnGithub': {
      const { file } = hold
      return t`The bot changed ${file}, which GitHub acts on by itself. The commits are in the worktree. Look at them and push the branch yourself.`
    }
    case 'secret': {
      const { file } = hold
      return t`${file} looks private, or like it has a password or key in it. Mood Code did not push the bot’s work. It is still in the worktree.`
    }
    case 'secretInWords':
      return t`A commit message, the branch name or the title looks like it has a password or key in it. Mood Code did not push the bot’s work. It is still in the worktree.`
    case 'filter': {
      const { file } = hold
      return t`${file} goes through a Git filter such as Git LFS, which Mood Code does not run for a bot. The work is still in the worktree. Commit and push it yourself.`
    }
  }
}

export const tellWorkEnd = (threadId: string, { pullRequest, kept, hold, problem }: WorkEnd, commitsWork: boolean) => {
  if (pullRequest !== null) appendNotice(threadId, t`Mood Code opened a draft pull request: ${pullRequest}`, 'info')
  if (kept.length > 0) {
    const refs = kept.join(', ')
    appendNotice(
      threadId,
      t`This bot does not commit its work, so Mood Code took its commits back. The files stay changed, and the commits are kept under ${refs}.`,
      'info'
    )
  }
  if (hold !== null) appendNotice(threadId, holdText(hold, commitsWork), 'error')
  if (problem !== null)
    appendNotice(threadId, t`Mood Code could not finish the branch of this run: ${problem}`, 'error')
}

export const tellSent = (threadId: string, place: string, sent: SentAnswer) => {
  switch (sent.kind) {
    case 'nothing':
    case 'posted':
      return
    case 'withheld':
      appendNotice(
        threadId,
        t`The answer looks like it has a password or key in it, so Mood Code did not post it in ${place}. The person got a note instead.`,
        'error'
      )
      return
    case 'later': {
      const { reason } = sent
      appendNotice(threadId, t`The answer is not in ${place} yet. Mood Code keeps trying for a day. ${reason}`, 'info')
      return
    }
    case 'unsure': {
      const { reason } = sent
      appendNotice(
        threadId,
        t`The answer may be missing in ${place}. Mood Code did not post it again, because it could then be there twice. ${reason}`,
        'error'
      )
      return
    }
    case 'failed': {
      const { reason } = sent
      appendNotice(threadId, t`The answer could not be posted in ${place}: ${reason}`, 'error')
    }
  }
}
