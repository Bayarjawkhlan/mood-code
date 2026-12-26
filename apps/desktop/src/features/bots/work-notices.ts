import { t } from '@lingui/core/macro'
import { appendNotice } from '@/features/threads/utils'
import type { SentAnswer, WorkEnd, WorkHold } from '@/lib/ipc'

const holdText = (hold: WorkHold) => {
  switch (hold.kind) {
    case 'noRecord':
      return t`Mood Code has no note of how this run began, so it opened no pull request. The work is in the worktree.`
    case 'startNotPublished':
      return t`This run started from commits that are not on GitHub yet, so Mood Code opened no pull request. Push your branch first. The work is in the worktree.`
    case 'otherBranch': {
      const { branch } = hold
      return t`The bot switched to ${branch}, so Mood Code cannot tell its work from what was there and opened no pull request. The work is in the worktree.`
    }
    case 'runsOnGithub': {
      const { file } = hold
      return t`The bot changed ${file}, which GitHub or a build service acts on by itself, so Mood Code opened no pull request. Look at the work in the worktree and push it yourself.`
    }
    case 'secret': {
      const { file } = hold
      return t`${file} looks private, or like it has a password or key in it, so Mood Code opened no pull request. The work is in the worktree.`
    }
    case 'ownersFile': {
      const { file } = hold
      return t`${file} has something in it from one of your ignored files, such as .env, so Mood Code opened no pull request. The work is in the worktree.`
    }
    case 'ignoreList': {
      const { file } = hold
      return t`${file} is too large for Mood Code to tell which files are ignored, so it opened no pull request. The work is in the worktree.`
    }
    case 'secretInWords':
      return t`The title or text of the pull request, or the name of its branch, looks like it has a password or key in it, so Mood Code opened no pull request. The work is in the worktree.`
    case 'filter': {
      const { file } = hold
      return t`${file} goes through a Git filter such as Git LFS, which Mood Code does not run for a bot, so it opened no pull request. Commit and push the work in the worktree yourself.`
    }
    case 'notPlain': {
      const { file } = hold
      return t`${file} is a link that leads out of the project or not a plain file, so Mood Code opened no pull request. The work is in the worktree.`
    }
    case 'nested': {
      const { folder } = hold
      return t`${folder} is a Git repository of its own, so Mood Code opened no pull request. The work is in the worktree.`
    }
    case 'tooLarge': {
      const { file } = hold
      return t`${file} is too large for a bot’s pull request. A file can have 10 MB and all of them 50 MB. The work is in the worktree.`
    }
    case 'tooMany': {
      const { limit } = hold
      return t`The bot changed more than ${limit} files, the most a bot’s pull request can have. The work is in the worktree.`
    }
  }
}

export const tellWorkEnd = (threadId: string, { pullRequest, leftOut, hasCommits, hold, problem }: WorkEnd) => {
  if (pullRequest !== null) appendNotice(threadId, t`Mood Code opened a draft pull request: ${pullRequest}`, 'info')
  if (leftOut.length > 0) {
    const files = leftOut.join(', ')
    appendNotice(threadId, t`These files are not in the pull request: ${files}`, 'info')
  }
  if (hasCommits)
    appendNotice(
      threadId,
      t`This bot does not commit its work, but it did this time. Mood Code left the commits on the branch.`,
      'info'
    )
  if (hold !== null) appendNotice(threadId, holdText(hold), 'error')
  if (problem !== null) appendNotice(threadId, t`Mood Code could not open the pull request: ${problem}`, 'error')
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
