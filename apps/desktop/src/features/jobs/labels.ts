import { plural, t } from '@lingui/core/macro'
import { ACCESS_OPTIONS } from '@/features/settings/constants'
import { formatCost } from '@/features/threads/tool-runs'
import { formatDuration } from '@/features/workspace/utils'
import { CLOCK, WEEKDAY_DAY, formatClock, formatDate, isSameDay } from '@/lib/dates'
import { formattingLocale, translate } from '@/lib/i18n'
import type { Access, JobRisk, LandOthers } from '@/lib/ipc'
import type { AwayReport } from './away'
import { KIND_HINTS } from './constants'
import type { FactoryState, StartWarning } from './engine'
import type { SpentTotal } from './facts'
import type { NotAlone } from './land'
import type { Overlap } from './overlaps'
import type { Stopper } from './several'
import type { CutOff, Job, JobEvent, JobGroup, JobReason, JobView, LandMode, LandProblem, NotCommitted } from './types'

export const accessLabel = (access: Access) =>
  translate((ACCESS_OPTIONS.find(({ id }) => id === access) ?? ACCESS_OPTIONS[0]).label)

const DAY_MS = 24 * 60 * 60 * 1000

export const whenLabel = (at: number, now: number) => {
  const time = formatClock(at)
  if (isSameDay(at, now)) return t`Today ${time}`
  if (isSameDay(at, now + DAY_MS)) return t`Tomorrow ${time}`
  if (isSameDay(at, now - DAY_MS)) return t`Yesterday ${time}`
  return formatDate(at, { ...WEEKDAY_DAY, ...CLOCK })
}

const blockedLabel = ({ count, wave, title }: Extract<JobReason, { kind: 'blocked' }>) => {
  if (wave !== null)
    return plural(count, {
      one: `Starts after # job in wave ${wave}`,
      other: `Starts after # jobs in wave ${wave}`
    })
  return count === 1 ? t`Starts after “${title}”` : plural(count, { other: 'Starts after # jobs' })
}

const reviewLabel = ({ count, title }: Extract<JobReason, { kind: 'review' }>) =>
  count === 1
    ? t`Starts once you have reviewed “${title}”`
    : plural(count, { other: 'Starts once you have reviewed # jobs' })

const heldLabel = ({ title, why, count }: Extract<JobReason, { kind: 'heldBack' }>) => {
  if (count > 1) return plural(count, { other: 'Held back by # jobs before it' })
  switch (why) {
    case 'needsYou':
      return t`Held back: “${title}” needs you`
    case 'paused':
      return t`Held back: “${title}” is paused`
    case 'stopped':
      return t`Held back: “${title}” was stopped`
    case 'pending':
      return t`Held back: “${title}” is still in Pending`
  }
}

const finishedLabel = (how: Extract<JobReason, { kind: 'finished' }>['how']) => {
  switch (how) {
    case 'accepted':
      return t`Finished`
    case 'merged':
      return t`Merged`
    case 'anotherWay':
      return t`Done another way`
    case 'notNeeded':
      return t`Not needed`
    case 'settled':
      return t`Finished: its thread is settled`
    case 'threadDeleted':
      return t`Finished: its thread was deleted`
  }
}

type GateReason = Extract<
  JobReason,
  {
    kind:
      | 'lookingAtChanges'
      | 'checking'
      | 'checkWaits'
      | 'checkAsks'
      | 'reviewing'
      | 'reviewWaits'
      | 'planReady'
      | 'nothingChanged'
      | 'gitFailed'
      | 'checkFailed'
      | 'checkBroken'
      | 'filesKeepChanging'
      | 'checkOnlyThere'
      | 'inputsChanged'
      | 'notCommitted'
      | 'reviewChanges'
      | 'reviewFailed'
      | 'noReviewer'
  }
>

const checkFailedLabel = ({ isTimeout, rounds }: Extract<JobReason, { kind: 'checkFailed' }>) => {
  if (rounds > 0)
    return plural(rounds, {
      one: 'The check still fails after # fix',
      other: 'The check still fails after # fixes'
    })
  return isTimeout ? t`The check took too long` : t`The check failed`
}

const reviewChangesLabel = ({ count, rounds }: Extract<JobReason, { kind: 'reviewChanges' }>) =>
  rounds > 0
    ? plural(count, {
        one: 'The reviewer still objects to # point',
        other: 'The reviewer still objects to # points'
      })
    : plural(count, {
        one: 'The reviewer objects to # point',
        other: 'The reviewer objects to # points'
      })

const notCommittedLabel = ({ kind, text }: NotCommitted) => {
  switch (kind) {
    case 'hookFailed':
      return t`Its work could not be committed: a hook of the repository failed`
    case 'unfinished':
      return t`Its agent left a merge or a rebase half done`
    case 'otherBranch':
      return text === '' ? t`Its worktree is on no branch` : t`Its worktree is on another branch: ${text}`
    case 'tooLarge':
      return t`It left files too large to commit: ${text}`
    case 'asker':
      return t`Its agent left work that is not committed`
  }
}

const gateLabel = (reason: GateReason, now: number): string => {
  switch (reason.kind) {
    case 'lookingAtChanges':
      return t`Reading what it changed…`
    case 'checking':
      return t`Running the check`
    case 'checkWaits':
      return plural(reason.limit, {
        one: 'Waits for the check that runs now',
        other: 'Waits for one of # checks to end'
      })
    case 'checkAsks': {
      const { by } = reason
      return t`${by} asked for this, so the check waits for your yes`
    }
    case 'reviewing': {
      const { by } = reason
      return by === '' ? t`Starting a review…` : t`${by} reviews it`
    }
    case 'reviewWaits': {
      if (reason.at === null) return t`Its review waits for the usage limit`
      const when = whenLabel(reason.at, now)
      return t`Its review waits for the usage limit, tries again ${when}`
    }
    case 'planReady':
      return t`Its plan waits for your yes`
    case 'nothingChanged':
      return t`Handed in, but no file changed`
    case 'gitFailed': {
      const { text } = reason
      return t`Git could not read its change: ${text}`
    }
    case 'checkFailed':
      return checkFailedLabel(reason)
    case 'checkBroken': {
      const { text } = reason
      return t`The check could not run: ${text}`
    }
    case 'filesKeepChanging':
      return t`Its files kept changing after it handed in`
    case 'checkOnlyThere':
      return t`The check passes in the agent’s folder, but not in a clean copy of its commit`
    case 'inputsChanged':
      return t`The check passed, but the job changed what it depends on`
    case 'notCommitted':
      return notCommittedLabel(reason.what)
    case 'reviewChanges':
      return reviewChangesLabel(reason)
    case 'reviewFailed': {
      const { text } = reason
      return t`No review came through: ${text}`
    }
    case 'noReviewer':
      return noReviewerLabel(reason)
  }
}

const folderName = (folder: string) => folder.split('/').findLast((part) => part !== '') ?? folder

export const firstLabel = ({ name, count }: Pick<LandOthers, 'name' | 'count'>, target: string) =>
  plural(count, {
    one: `${target} gets # commit from ${name} first. Undo leaves it there.`,
    other: `${target} gets # commits from ${name} first. Undo leaves them there.`
  })

const obstacleLabel = (obstacle: Extract<LandProblem, { kind: 'blocked' }>['obstacle'], target: string) => {
  const folder = 'folder' in obstacle ? folderName(obstacle.folder) : ''
  switch (obstacle.kind) {
    case 'changes':
      return plural(obstacle.count, {
        one: `${target} is checked out in ${folder}, where # file has changes`,
        other: `${target} is checked out in ${folder}, where # files have changes`
      })
    case 'operation':
      return t`A merge, a rebase or something like it is half done in ${folder}`
    case 'locked':
      return t`Another Git command works in ${folder}, or left its index.lock behind`
    case 'inTheWay': {
      const paths = obstacle.paths.slice(0, 3).join(', ')
      return t`Files in ${folder} that Git does not show would be written over: ${paths}`
    }
    case 'submodule':
      return t`It changes a submodule, which Mood Code does not update in ${folder}`
    case 'sameName': {
      const paths = obstacle.paths.slice(0, 3).join(', ')
      return t`Two files differ only in upper and lower case: ${paths}`
    }
    case 'sparse':
      return t`${folder} is a sparse checkout, which Mood Code leaves alone`
    case 'severalCheckouts':
      return t`${target} is checked out in more than one folder`
    case 'others': {
      const { name, count, canForward } = obstacle
      if (canForward)
        return plural(count, {
          one: `${target} gets # commit from ${name} first, which waits for your click`,
          other: `${target} gets # commits from ${name} first, which waits for your click`
        })
      return plural(count, {
        one: `it holds # commit of ${name}, and ${target} has commits of its own beside it. Merge ${name} into ${target} first`,
        other: `it holds # commits of ${name}, and ${target} has commits of its own beside them. Merge ${name} into ${target} first`
      })
    }
    case 'agent': {
      const { title } = obstacle
      return t`“${title}” works in ${folder}, where ${target} is checked out`
    }
  }
}

export const landProblemLabel = (problem: LandProblem, target: string): string => {
  switch (problem.kind) {
    case 'conflict': {
      const files = problem.files.slice(0, 3).join(', ')
      return t`Conflicts with ${target} in ${files}`
    }
    case 'hookFailed':
      return t`Not merged: a hook of the repository failed`
    case 'checkFailed':
      return t`Not merged: the check failed`
    case 'notCommitted':
      return notCommittedLabel(problem.what)
    case 'blocked': {
      const why = obstacleLabel(problem.obstacle, target)
      return t`Not merged: ${why}`
    }
    case 'left': {
      const folder = folderName(problem.folder)
      const paths = problem.paths.slice(0, 5).join(', ')
      return t`Not merged: Git failed halfway in ${folder}. Mood Code changed these files there and could not put them back: ${paths}`
    }
    case 'nothing':
      return t`It has no commit that ${target} does not have`
    case 'keepsMoving':
      return t`Not merged: ${target} or its own files kept changing meanwhile`
    case 'changed':
      return t`Not merged: its branch changed since you looked. Look again, then merge.`
    case 'cutOff': {
      if (problem.obstacle !== null) {
        const why = obstacleLabel(problem.obstacle, target)
        return t`Nothing was merged into ${target}: Mood Code was closed halfway. Some of the files may still be in your checkout: ${why}`
      }
      if (problem.left.length === 0)
        return t`Nothing was merged into ${target}: Mood Code was closed before it was done`
      const paths = problem.left.slice(0, 5).join(', ')
      return t`Nothing was merged into ${target}: Mood Code was closed halfway. These files in your checkout were changed since or could not be put back, so they stay as they are: ${paths}`
    }
    case 'failed': {
      const { text } = problem
      return t`Not merged: ${text}`
    }
  }
}

// A card shows three lines, so the names of the files are left to the panel.
export const cardReasonLabel = (reason: JobReason, now: number): string => {
  if (reason.kind !== 'landStopped') return reasonLabel(reason, now)
  const { problem, target } = reason
  if (problem.kind === 'left')
    return plural(problem.paths.length, {
      one: 'Not merged. # file could not be put back: Git failed halfway.',
      other: 'Not merged. # files could not be put back: Git failed halfway.'
    })
  if (problem.kind !== 'cutOff') return reasonLabel(reason, now)
  if (problem.obstacle !== null) {
    const why = obstacleLabel(problem.obstacle, target)
    return t`Not merged, Mood Code was closed halfway: ${why}`
  }
  if (problem.left.length === 0) return reasonLabel(reason, now)
  return plural(problem.left.length, {
    one: 'Not merged. # file stays as it is: Mood Code was closed halfway.',
    other: 'Not merged. # files stay as they are: Mood Code was closed halfway.'
  })
}

export const undoCutOffLabel = ({ obstacle, left }: CutOff, target: string) => {
  if (obstacle !== null) {
    const why = obstacleLabel(obstacle, target)
    return t`Still merged into ${target}: Mood Code was closed halfway through the undo. Some files in your checkout may already be the old ones: ${why}`
  }
  if (left.length === 0) return t`Still merged into ${target}: Mood Code was closed before the undo was done`
  const paths = left.slice(0, 5).join(', ')
  return t`Still merged into ${target}: Mood Code was closed halfway through the undo. These files in your checkout were changed since or could not be put back, so they stay as they are: ${paths}`
}

const riskLabel = ({ rule, path, count }: JobRisk) => {
  const file = path === null ? '' : folderName(path)
  switch (rule) {
    case 'secret':
      return t`may hold a secret (${file})`
    case 'agentRules':
      return t`changes rules for agents (${file})`
    case 'ci':
      return t`changes CI (${file})`
    case 'auth':
      return t`touches sign-in or access (${file})`
    case 'payment':
      return t`touches payments (${file})`
    case 'migration':
      return t`has a database migration (${file})`
    case 'dependencies':
      return t`changes dependencies (${file})`
    case 'buildConfig':
      return t`changes how it is built (${file})`
    case 'deletion':
      return plural(count, { one: `deletes # file (${file})`, other: `deletes # files (${file} and others)` })
    case 'submodule':
      return t`changes a submodule (${file})`
    case 'fileMode':
      return t`changes file rights (${file})`
    case 'unknownKind':
      return t`has a file the rules do not know (${file})`
    case 'size':
      return plural(count, { one: 'is large, with # changed line', other: 'is large, with # changed lines' })
  }
}

// Why a rule left a finished job for the user.
export const notAloneLabel = (why: NotAlone) => {
  switch (why.kind) {
    case 'asker':
      return t`Someone else asked for it`
    case 'textBy': {
      const { name } = why
      return t`Its text is by ${name}`
    }
    case 'heldBack':
      return t`You decided against merging it`
    case 'bringsOthers':
      return t`It began on commits its target does not have, and would bring them along`
    case 'folder':
      return t`Its work is not all on a branch of its own`
    case 'notChecked':
      return t`Not checked`
    case 'notReviewed':
      return t`Not reviewed`
    case 'inputsChanged':
      return t`It changed what the check depends on`
    case 'risk': {
      const first = why.found[0]
      const risk = first ? riskLabel(first) : ''
      const more = why.found.length - 1
      return more > 0
        ? plural(more, { one: `It ${risk}, and # more rule holds it`, other: `It ${risk}, and # more rules hold it` })
        : t`It ${risk}`
    }
  }
}

const overLimitText = ({ what, limit }: Extract<JobReason, { kind: 'overLimit' }>) => {
  switch (what) {
    case 'time': {
      const time = formatDuration(limit * 60_000)
      return t`Stopped after ${time}, its time limit. Its work is kept.`
    }
    case 'tokens': {
      const count = limit.toLocaleString(formattingLocale())
      return t`Stopped after ${count} tokens, its limit. Its work is kept.`
    }
    case 'cost': {
      const cost = formatCost(limit)
      return t`Stopped after ${cost}, its cost limit. Its work is kept.`
    }
  }
}

const noReviewerLabel = ({ why, by }: Extract<JobReason, { kind: 'noReviewer' }>) => {
  switch (why) {
    case 'gone':
      return by === '' ? t`Not reviewed: its reviewer is gone` : t`Not reviewed: ${by} is turned off`
    case 'canWrite':
      return t`Not reviewed: ${by} cannot be kept from writing. Pick a reviewer in Settings → Threads.`
    case 'signedOut':
      return t`Not reviewed: ${by} is signed out`
  }
}

export const reasonLabel = (reason: JobReason, now: number): string => {
  switch (reason.kind) {
    case 'startFailed': {
      const { text } = reason
      return t`Could not start: ${text}`
    }
    case 'keepsWork':
      return t`Keeps its work from before`
    case 'noProject':
      return t`Its project was removed`
    case 'blocked':
      return blockedLabel(reason)
    case 'review':
      return reviewLabel(reason)
    case 'heldBack':
      return heldLabel(reason)
    case 'planned':
      return whenLabel(reason.at, now)
    case 'factoryPaused':
      return t`Starts when the factory runs again`
    case 'full':
      return reason.scope === 'all'
        ? plural(reason.limit, {
            one: 'Waits for the running job to end',
            other: 'Waits for one of # running jobs to end'
          })
        : plural(reason.limit, {
            one: 'Waits for the job running in this project',
            other: 'Waits for one of # jobs in this project'
          })
    case 'folderBusy': {
      const { title } = reason
      return t`Waits for “${title}”, which works in the same folder`
    }
    case 'accountLimit': {
      if (reason.at === null) return t`Waits for the usage limit`
      const when = whenLabel(reason.at, now)
      return t`Waits for the usage limit, tries again ${when}`
    }
    case 'next':
      return t`Starts in a moment`
    case 'question': {
      const { text } = reason
      return text === '' ? t`Asks a question` : t`Asks: ${text}`
    }
    case 'approval': {
      const { tool } = reason
      return t`Needs approval: ${tool}`
    }
    case 'confirm':
      return t`Wants you to confirm something`
    case 'failed': {
      const { text } = reason
      return text === null ? t`The agent failed` : t`Failed: ${text}`
    }
    case 'usageLimit': {
      if (reason.resetsAt === null) return t`Stopped at the usage limit`
      const when = whenLabel(reason.resetsAt, now)
      return t`Stopped at the usage limit, which resets ${when}`
    }
    case 'noHandIn':
      return t`Ended without handing in`
    case 'missed': {
      const when = whenLabel(reason.at, now)
      return t`Missed its time: ${when}`
    }
    case 'interruptedAgain':
      return t`Cut off twice when Mood Code closed`
    case 'threadDeleted':
      return t`Its thread was deleted`
    case 'paused':
      return t`Paused by you`
    case 'stoppedInThread':
      return t`Stopped in its thread`
    case 'interrupted':
      return t`Cut off when Mood Code closed, goes on by itself`
    case 'stopping':
      return t`Stopping…`
    case 'limit': {
      const when = whenLabel(reason.at, now)
      return t`Usage limit, goes on ${when}`
    }
    case 'overLimit':
      return overLimitText(reason)
    case 'usageHigh': {
      const { percent } = reason
      const when = whenLabel(reason.at, now)
      return t`Waits: ${percent} % of the usage window is used, goes on ${when}`
    }
    case 'starting':
      return t`Starting…`
    case 'moving':
      return t`Has to change files, so it goes on as Code`
    case 'handingIn':
      return t`Handing in…`
    case 'handedIn':
      return t`Ready for you to look at`
    case 'stopped':
      return t`Stopped before it was finished`
    case 'finished':
      return finishedLabel(reason.how)
    case 'landing': {
      const { target } = reason
      return t`Merging into ${target}…`
    }
    case 'landed': {
      const { target } = reason
      return t`On ${target}, which you still merge`
    }
    case 'landStopped':
      return landProblemLabel(reason.problem, reason.target)
    default:
      return gateLabel(reason, now)
  }
}

export const warningLabel = (warning: StartWarning) => {
  switch (warning.kind) {
    case 'asker': {
      const { name, access, isLimited } = warning
      const level = accessLabel(access)
      if (!isLimited)
        return t`${name} asked for this job. Started for them, its agent may use at most “${level}”. As your own job it gets your access.`
      return t`${name} asked for this job. Started for them, its agent may use at most “${level}” and reads only this project. As your own job it gets your access.`
    }
    case 'textBy': {
      const { name } = warning
      return t`The text of this job is by ${name}. Started as it is, only you can merge it. As your own job it follows your merge rules.`
    }
    case 'noProject':
      return t`Its project was removed. Give the job another one first.`
    case 'folderBusy': {
      const { title } = warning
      return t`“${title}” works in the same folder. Without Git, two jobs there would overwrite each other.`
    }
    case 'accountLimit':
      return t`Its account is at the usage limit, so the agent may stop again right away.`
    case 'usageHigh': {
      const { percent } = warning
      return t`${percent} % of its account’s usage window is used, more than you let the factory use.`
    }
    case 'full':
      return warning.scope === 'all'
        ? plural(warning.limit, {
            one: '# job is running, which is the limit.',
            other: '# jobs are running, which is the limit.'
          })
        : plural(warning.limit, {
            one: '# job is running in this project, which is the limit.',
            other: '# jobs are running in this project, which is the limit.'
          })
    case 'blocked': {
      const { title, count } = warning
      return count === 1
        ? t`“${title}” comes first and is not finished.`
        : plural(count, { other: '# jobs come first and are not finished.' })
    }
    case 'review': {
      const { title, count } = warning
      return count === 1
        ? t`“${title}” comes first and still waits for your review.`
        : plural(count, {
            other: '# jobs come first and still wait for your review.'
          })
    }
    case 'heldBack': {
      const { title } = warning
      return t`“${title}” comes first and did not finish.`
    }
  }
}

type KindFacts = Pick<Job, 'kind' | 'wantsReview'> & { canOnlyRead: boolean }

export const kindHint = ({ kind, wantsReview, canOnlyRead }: KindFacts) => {
  if (kind === 'research' && !canOnlyRead)
    return t`Its agent cannot be kept from writing, so it works in a worktree and hands in a report there.`
  if (kind === 'code' && !wantsReview)
    return t`Its agent works in a worktree. Mood Code runs your check, and nobody reviews the change.`
  return translate(KIND_HINTS[kind])
}

export const factoryLabel = (state: FactoryState, now: number) => {
  switch (state.kind) {
    case 'paused':
      return t`Nothing new starts until you turn it on.`
    case 'empty':
      return t`Nothing is waiting to start.`
    case 'full':
      return plural(state.limit, {
        one: 'The next job starts when the running one ends.',
        other: 'The next job starts when one of # ends.'
      })
    case 'starting': {
      const { title } = state
      return t`Starting now: ${title}`
    }
    case 'planned': {
      const { title } = state
      const when = whenLabel(state.at, now)
      return t`Next: ${title}, ${when}`
    }
    case 'held': {
      const { title } = state
      const reason = reasonLabel(state.reason, now)
      return t`Next: ${title}. ${reason}.`
    }
  }
}

export const groupLabel = (group: JobGroup, wave: number) => {
  switch (group) {
    case 'needsYou':
      return t`Needs you`
    case 'wave':
      return t`Wave ${wave}`
    case 'planned':
      return t`Planned`
    case 'paused':
      return t`Paused`
    case 'toReview':
      return t`To review`
    case 'finished':
      return t({ message: 'Finished', context: 'Jobs' })
  }
}

export const landModeLabel = (mode: LandMode) => {
  switch (mode) {
    case 'ask':
      return t`Ask me before merging`
    case 'collect':
      return t`Collect on a landing branch`
    case 'lowRisk':
      return t`Merge when low risk`
  }
}

type SeveralFacts = { count: number; running: number; waves: number; startAt: number | null }

export const severalLabel = ({ count, running, waves, startAt }: SeveralFacts, now: number) => {
  const jobs = plural(count, { one: '# job', other: '# jobs' })
  const inWaves = waves > 1 ? plural(waves, { other: `${jobs} in # waves` }) : jobs
  const beside = running < count ? t`${inWaves}, ${running} at a time` : inWaves
  if (startAt === null) return t`${beside}, from now on.`
  const when = isSameDay(startAt, now) ? formatClock(startAt) : formatDate(startAt, { ...WEEKDAY_DAY, ...CLOCK })
  return t`${beside}, from ${when}.`
}

export const landNote = (modes: ReadonlyArray<LandMode>) => {
  const [mode] = modes
  if (modes.length > 1) return t`Each project follows its own merge rule.`
  switch (mode) {
    case 'collect':
      return t`What passes its check and review goes onto a landing branch, which you merge once.`
    case 'lowRisk':
      return t`What passes and is low risk is merged by itself. The rest waits for your review.`
    default:
      return t`Each waits for your review.`
  }
}

export const stopperLabel = (stopper: Stopper, project: string, isOneOfMany: boolean) => {
  switch (stopper.kind) {
    case 'paused':
      return t`Jobs are paused, so none of them starts.`
    case 'noCheck':
      if (stopper.wave === null) return t`“${project}” has no confirmed check command, so its jobs come back unchecked.`
      return t`“${project}” has no confirmed check command. Without a check nothing lands by itself, so wave ${stopper.wave} waits for you.`
    case 'wavesWait': {
      const { wave, mode } = stopper
      const before = wave - 1
      if (mode === 'lowRisk') return t`Wave ${wave} waits until you merge what is not low risk.`
      return isOneOfMany
        ? t`In “${project}”, wave ${wave} waits until you merge wave ${before}.`
        : t`Wave ${wave} waits until you merge wave ${before}.`
    }
    case 'open': {
      const { wave, jobs } = stopper
      const title = jobs[0]?.title ?? ''
      return jobs.length === 1
        ? t`Wave ${wave} also waits for “${title}”, which is still open and needs you.`
        : plural(jobs.length, { other: `Wave ${wave} also waits for # open jobs that need you.` })
    }
    case 'ownersInTheWay': {
      const { wave, jobs } = stopper
      const title = jobs[0]?.title ?? ''
      return jobs.length === 1
        ? t`Only you can merge “${title}”, so wave ${wave} waits for you.`
        : plural(jobs.length, { other: `Only you can merge # of these jobs, so wave ${wave} waits for you.` })
    }
    case 'asksBefore': {
      const title = stopper.jobs[0]?.title ?? ''
      return stopper.jobs.length === 1
        ? t`The access of “${title}” lets its agent stop and ask you before a command.`
        : plural(stopper.jobs.length, {
            other: 'The access of # jobs lets their agents stop and ask you before a command.'
          })
    }
    case 'othersText':
      return plural(stopper.jobs.length, {
        one: '# job was written by someone else and keeps asking.',
        other: '# jobs were written by someone else and keep asking.'
      })
    case 'asksPlan': {
      const title = stopper.jobs[0]?.title ?? ''
      return stopper.jobs.length === 1
        ? t`“${title}” shows you its plan first and waits for your yes.`
        : plural(stopper.jobs.length, { other: '# jobs show you their plan first and wait for your yes.' })
    }
  }
}

const sentBackLabel = (why: string | null) => {
  switch (why) {
    case 'check':
      return t`Sent back to fix the check`
    case 'review':
      return t`Sent back with the review`
    case 'conflict':
      return t`Sent back to resolve a conflict`
    case 'commit':
      return t`Sent back to commit its work`
    default:
      return t`Sent back: no file had changed`
  }
}

const hitLimitLabel = (what: string | null) => {
  switch (what) {
    case 'tokens':
      return t`Stopped at its token limit`
    case 'cost':
      return t`Stopped at its cost limit`
    default:
      return t`Stopped at its time limit`
  }
}

export const eventLabel = ({ kind, text }: JobEvent) => {
  switch (kind) {
    case 'created':
      return t`Created`
    case 'queued':
      return t`Queued`
    case 'unqueued':
      return t`Moved back to Pending`
    case 'started':
      return t`Started`
    case 'startFailed':
      return text === null ? t`Could not start` : t`Could not start: ${text}`
    case 'moved':
      return text === null
        ? t`Went on as Code, with what it had found`
        : t`Went on as Code, with what it had found: ${text}`
    case 'paused':
      return t`Paused`
    case 'wentOn':
      return t`Went on`
    case 'interrupted':
      return t`Cut off when Mood Code closed`
    case 'askedHandIn':
      return t`Asked to hand in`
    case 'handedIn':
      return t`Handed in`
    case 'planned':
      return t`Sent its plan`
    case 'planApproved':
      return t`You said yes to the plan`
    case 'planReturned':
      return text === null ? t`You asked for another plan` : t`You asked for another plan: ${text}`
    case 'checkPassed':
      return t`The check passed`
    case 'checkFailed':
      return t`The check failed`
    case 'reviewPassed':
      return text ? t`${text} reviewed it: pass` : t`Reviewed: pass`
    case 'reviewChanges':
      return t`Reviewed: changes asked for`
    case 'reviewFailed':
      return text === null ? t`The review failed` : t`The review failed: ${text}`
    case 'sentBack':
      return sentBackLabel(text)
    case 'tookAsIs':
      return t`You took it as it is`
    case 'tookIn':
      return t`Took in ${text ?? ''}, so it is checked again`
    case 'landed':
      return t`Merged into ${text ?? ''}`
    case 'landStopped':
      return text ?? t`Not merged`
    case 'hitLimit':
      return hitLimitLabel(text)
    case 'landUndone':
      return t`Its merge into ${text ?? ''} was undone`
    case 'filesPutBack':
      return t`Mood Code was closed halfway. Put back in your checkout: ${text ?? ''}`
    case 'stopped':
      return t`Stopped`
    case 'reopened':
      return text === null ? t`Changes requested` : t`Changes requested: ${text}`
    case 'finished':
      return t`Finished`
    case 'closed':
      return text === null ? t`Closed` : t`Closed: ${text}`
    case 'threadDeleted':
      return t`Its thread was deleted`
  }
}

// What is ready, what needs the user and what it cost, one line each.
export const awayLines = ({ ready, needsYou, spent }: Pick<AwayReport, 'ready' | 'needsYou' | 'spent'>) =>
  [
    ready.length === 0
      ? t`Nothing is ready to look at`
      : plural(ready.length, { one: '# job is ready to look at', other: '# jobs are ready to look at' }),
    needsYou.length === 0
      ? t`Nothing needs you`
      : plural(needsYou.length, { one: '# job needs you', other: '# jobs need you' }),
    spentLabel(spent)
  ] as const

const spentLabel = ({ workedMs, tokens, costUsd }: SpentTotal) => {
  const time = formatDuration(workedMs)
  const count = tokens === null ? '' : tokens.toLocaleString(formattingLocale(), { notation: 'compact' })
  const parts = [
    costUsd === null ? null : formatCost(costUsd),
    workedMs < 1000 ? null : t`${time} of agent work`,
    tokens === null ? null : t`${count} tokens`
  ].filter((part) => part !== null)
  return parts.length === 0 ? t`No agent worked` : parts.join(', ')
}

export const workedLabel = (ms: number) => formatDuration(ms)

// Read out with the card, so its place is known without seeing the column.
export const cardLabel = (job: Job, view: JobView, column: string, now: number) =>
  [job.title, column, view.reason ? reasonLabel(view.reason, now) : null].filter((part) => part !== null).join(', ')

export const overlapText = ({ file, others }: Overlap) => {
  const name = file.slice(file.lastIndexOf('/') + 1)
  const title = others[0]?.title ?? ''
  const more = others.length - 1
  return more > 0
    ? plural(more, {
        one: `Also changes ${name}: ${title} and # more`,
        other: `Also changes ${name}: ${title} and # more`
      })
    : t`Also changes ${name}: ${title}`
}

export const holdsBackNoMore = () => t`The check and the review do not hold it back any more.`
