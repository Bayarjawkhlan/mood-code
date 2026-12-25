import { plural, t } from '@lingui/core/macro'
import { ignoredLabel } from '@/features/worktrees/utils'
import type { LandLook, LandOthers } from '@/lib/ipc'
import { outsiderName } from './asker'
import { canStartAnyway } from './engine'
import type { StartWarning } from './engine'
import { firstLabel, holdsBackNoMore, landProblemLabel, notAloneLabel, warningLabel } from './labels'
import { landsAsIs, whyAsIs, whyUnproven } from './landing'
import type { MergeView } from './landing'
import { isReadable } from './remains'
import type { JobRemains, Remains } from './remains'
import type { Job } from './types'

// What the app asks before a job's action, in the same words in its dialogs and on a phone.

export type QuestionLine = { text: string; isWarning: boolean }

export type Question = { title: string; lines: Array<QuestionLine> }

const plain = (text: string): QuestionLine => ({ text, isWarning: false })

const warning = (text: string): QuestionLine => ({ text, isWarning: true })

export const isTheirs = (warnings: ReadonlyArray<StartWarning>) =>
  warnings.some(({ kind }) => kind === 'asker' || kind === 'textBy')

export const startQuestion = ({ title }: Pick<Job, 'title'>, warnings: ReadonlyArray<StartWarning>): Question => ({
  title: !canStartAnyway(warnings)
    ? t`“${title}” cannot start now`
    : warnings.length === 0 || (isTheirs(warnings) && warnings.length === 1)
      ? t`Start “${title}”?`
      : t`Start “${title}” anyway?`,
  lines: warnings.map((one) => plain(warningLabel(one)))
})

const remainsLine = ({ branch, uncommitted, commits }: JobRemains) => {
  const files =
    uncommitted === 0
      ? t`Its worktree has no uncommitted files.`
      : plural(uncommitted, {
          one: 'Its worktree has # uncommitted file.',
          other: 'Its worktree has # uncommitted files.'
        })
  const only = commits
    ? plural(commits, {
        one: `# commit is only on the branch ${branch}.`,
        other: `# commits are only on the branch ${branch}.`
      })
    : ''
  return [files, only].filter((part) => part !== '').join(' ')
}

const ignoredLines = (remains: JobRemains): Array<QuestionLine> => {
  const ignored = ignoredLabel(remains.ignored)
  return ignored === null ? [] : [warning(t`${ignored}. Files git ignores are on no branch.`)]
}

// What goes for good with the worktree, in the same words wherever it can be deleted.
export const lossText = ({ uncommitted }: JobRemains, { alsoBranch }: { alsoBranch: boolean }) => {
  if (uncommitted === 0)
    return alsoBranch
      ? t`Throwing the work away deletes the worktree and the branch with its commits.`
      : t`Throwing the work away deletes the worktree. Commits stay on their branch.`
  return alsoBranch
    ? plural(uncommitted, {
        one: 'Throwing the work away deletes the worktree, that file and the branch with its commits for good.',
        other: 'Throwing the work away deletes the worktree, those # files and the branch with its commits for good.'
      })
    : plural(uncommitted, {
        one: 'Throwing the work away deletes the worktree and that file for good. Commits stay on their branch.',
        other: 'Throwing the work away deletes the worktree and those # files for good. Commits stay on their branch.'
      })
}

const lossLines = (remains: JobRemains, how: { alsoBranch: boolean }) => [
  ...ignoredLines(remains),
  plain(lossText(remains, how))
]

const sharerLine = (sharer: string) => plain(t`“${sharer}” works in the same worktree, so its files stay.`)

// Nothing can be thrown away while a thread outside the job works in the same worktree.
export const canThrowAway = (remains: Remains | undefined): remains is JobRemains =>
  isReadable(remains) && remains.sharers.length === 0

export const branchTickText = ({ branch, only }: Pick<JobRemains, 'branch' | 'only'>) =>
  plural(only.length, {
    one: `Also delete the branch ${branch} and its commit, which is nowhere else`,
    other: `Also delete the branch ${branch} and its # commits, which are nowhere else`
  })

type Known = { remains: Remains | undefined; alsoBranch: boolean }

const readingLine = () => plain(t`Reading what is in its worktree…`)

const unreadableLine = (problem: string) =>
  warning(t`Git could not read its worktree, so nothing in it can be thrown away: ${problem}`)

export const stopQuestion = (
  { title, isReadOnly }: Pick<Job, 'title' | 'isReadOnly'>,
  { remains, alsoBranch }: Known
): Question => {
  const about = () => {
    if (remains === undefined) return [readingLine()]
    if (remains === null)
      return [
        plain(
          isReadOnly
            ? t`It only read, so there is nothing to throw away.`
            : t`It has no worktree of its own, so what it changed stays in the folder.`
        )
      ]
    if (!isReadable(remains)) return [unreadableLine(remains.problem)]
    const [sharer] = remains.sharers
    return [
      plain(remainsLine(remains)),
      ...(sharer === undefined ? lossLines(remains, { alsoBranch }) : [sharerLine(sharer)])
    ]
  }
  return {
    title: t`Stop “${title}”?`,
    lines: [plain(t`Its agent and its sub-threads stop, and the job goes back to Pending.`), ...about()]
  }
}

export const settleQuestion = (
  { title, work }: Pick<Job, 'title' | 'work'>,
  { remains, alsoBranch }: Known
): Question => {
  const branch = work?.branch ?? ''
  const { only, uncommitted } = isReadable(remains) ? remains : { only: [], uncommitted: 0 }
  const count = only.length
  const settledLine = () => plain(t`Its thread is settled. A worktree with nothing to lose goes as your settings say.`)
  const about = () => {
    if (remains === undefined) return [readingLine()]
    if (remains && !isReadable(remains)) return [unreadableLine(remains.problem), settledLine()]
    if (remains && alsoBranch) return [plain(remainsLine(remains)), ...lossLines(remains, { alsoBranch: true })]
    return [
      plain(
        count > 0
          ? plural(count, {
              one: `# commit is only on the branch ${branch}, and stays there.`,
              other: `# commits are only on the branch ${branch}, and stay there.`
            })
          : t`Nothing of it is missing elsewhere: it has no commit of its own.`
      ),
      ...(uncommitted > 0
        ? [
            plain(
              plural(uncommitted, {
                one: '# file in its worktree is not committed.',
                other: '# files in its worktree are not committed.'
              })
            )
          ]
        : []),
      settledLine()
    ]
  }
  return { title: t`Finish “${title}” without merging it?`, lines: about() }
}

export const throwAwayQuestion = ({ title }: Pick<Job, 'title'>, remains: Remains | undefined): Question => {
  const about = () => {
    if (remains === undefined) return [readingLine()]
    if (remains === null) return [plain(t`It has no worktree of its own any more, so there is nothing to throw away.`)]
    if (!isReadable(remains)) return [unreadableLine(remains.problem)]
    const [sharer] = remains.sharers
    if (sharer !== undefined) return [sharerLine(sharer)]
    return [
      plain(remainsLine(remains)),
      ...lossLines(remains, { alsoBranch: true }),
      plain(t`The job goes to Finished as not needed. Its thread stays.`)
    ]
  }
  return { title: t`Throw away the work of “${title}”?`, lines: about() }
}

type Deleted = Pick<Job, 'title' | 'images' | 'report' | 'threadId'>

export const deleteQuestion = ({ title, images, report, threadId }: Deleted): Question => ({
  title: t`Delete “${title}”?`,
  lines: [
    ...(report === null
      ? []
      : [plain(t`Its report is deleted with it, for good. Save it to the project first if you want to keep it.`)]),
    ...(images.length === 0 ? [] : [plain(t`Its images are deleted with it, for good.`)]),
    ...(threadId === null ? [] : [plain(t`Its thread and its files stay where they are.`)])
  ]
})

export const finishQuestion = ({ title }: Pick<Job, 'title'>): Question => ({ title: t`Finish “${title}”?`, lines: [] })

export const takeAsIsQuestion = ({ title }: Pick<Job, 'title'>): Question => ({
  title: t`Take “${title}” as it is?`,
  lines: [plain(holdsBackNoMore())]
})

// Merging

const behindLines = (behind: number, target: string, hasCheck: boolean) => {
  if (behind === 0) return []
  return [
    plain(
      hasCheck
        ? plural(behind, {
            one: `${target} has # newer commit. Mood Code takes it in first and checks the result again, which takes a while.`,
            other: `${target} has # newer commits. Mood Code takes them in first and checks the result again, which takes a while.`
          })
        : plural(behind, {
            one: `${target} has # newer commit. Mood Code takes it in first.`,
            other: `${target} has # newer commits. Mood Code takes them in first.`
          })
    )
  ]
}

const othersLines = (others: LandOthers | null, target: string) => (others ? [plain(firstLabel(others, target))] : [])

const foreignLines = (count: number, { bringsOthers }: Pick<Job, 'bringsOthers'>) => {
  if (count > 0)
    return [
      warning(
        plural(count, {
          one: '# of these commits is not its own: it was on the branch the job began on.',
          other: '# of these commits are not its own: they were on the branch the job began on.'
        })
      )
    ]
  return bringsOthers ? [warning(notAloneLabel({ kind: 'bringsOthers' }))] : []
}

export const uncommittedText = ({ uncommitted }: Pick<LandLook, 'uncommitted'>) =>
  uncommitted
    ? plural(uncommitted, {
        one: '# file is not committed yet. Mood Code commits it first.',
        other: '# files are not committed yet. Mood Code commits them first.'
      })
    : null

const staysHere = () => t`This stays on your Mac. Nothing is pushed.`

const asIsLine = (job: Job) => {
  if (job.phase.kind === 'stopped')
    return warning(t`Its agent was stopped before it had finished. Merging it now is your decision alone.`)
  return warning(t`${notAloneLabel(whyAsIs(job))}. Merging it now is your decision alone.`)
}

const weakLines = (job: Job) => {
  const why = whyUnproven(job)
  return why === null ? [] : [warning(t`${why}. Its recipe does not ask for it.`)]
}

export const mergeQuestion = (job: Job, target: string, view: MergeView | null): Question => {
  const { textBy } = job
  const isAsIs = landsAsIs(job)
  const asker = outsiderName(job)
  const about = () => {
    if (view === null) return []
    if (view.problem) return [warning(landProblemLabel(view.problem, target))]
    return [...othersLines(view.look.others, target), ...behindLines(view.look.behind, target, !isAsIs)]
  }
  return {
    title: t`Merge into ${target}?`,
    lines: [
      ...about(),
      ...foreignLines(view?.look.foreign ?? 0, job),
      ...(isAsIs ? [asIsLine(job)] : weakLines(job)),
      ...(asker !== null || textBy === null
        ? []
        : [plain(t`The text of this job is by ${textBy}. Read the change before you merge it.`)]),
      ...(asker === null ? [] : [plain(t`${asker} asked for this job. Read the change before you merge it.`)]),
      plain(staysHere())
    ]
  }
}

type AllFacts = {
  targets: ReadonlyArray<string>
  count: number
  // Null while Git is asked.
  firsts: ReadonlyArray<{ target: string; others: LandOthers }> | null
}

export const mergeAllQuestion = ({ targets: names, count, firsts }: AllFacts): Question => {
  const targets = names.join(', ')
  return {
    title: plural(count, {
      one: `Merge # job into ${targets}?`,
      other: `Merge # jobs into ${targets}, one by one?`
    }),
    lines: [
      ...(firsts ?? []).map(({ target, others }) => plain(firstLabel(others, target))),
      plain(
        t`Each one is checked again when the one before it changed something. It stops at the first problem, and you can undo all of it until you push.`
      )
    ]
  }
}

type NightFacts = { base: string; view: MergeView | null; isAsIs: boolean; hasCheck: boolean }

export const mergeNightQuestion = ({ base, view, isAsIs, hasCheck }: NightFacts): Question => {
  const about = () => {
    if (view === null) return []
    if (view.problem) return [warning(landProblemLabel(view.problem, base))]
    return [...othersLines(view.look.others, base), ...behindLines(view.look.behind, base, hasCheck && !isAsIs)]
  }
  return {
    title: t`Merge the landing branch into ${base}?`,
    lines: [
      ...about(),
      ...(isAsIs ? [warning(t`The check failed on the whole branch. Merging it now is your decision alone.`)] : []),
      plain(staysHere())
    ]
  }
}
