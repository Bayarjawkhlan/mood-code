import { t } from '@lingui/core/macro'
import { outsiderName } from './asker'
import { notAloneLabel, overlapText } from './labels'
import { whyNotAlone } from './land'
import type { LandRules } from './land'
import type { Overlap } from './overlaps'
import { hasStage } from './recipes'
import { resultLines } from './results'
import type { Job, JobStage, JobView, Recipe } from './types'

const hasRun = ({ check, review, plan, tries }: Job, stage: JobStage) => {
  switch (stage) {
    case 'plan':
      return plan !== null
    case 'build':
      return true
    case 'check':
      return check !== null
    case 'review':
      return review !== null && review.verdict !== null
    case 'fix':
      return tries.checkFixes + tries.reviewFixes > 0
  }
}

type StageState = 'ahead' | 'now' | 'stuck' | 'done' | 'skipped'

type StageFacts = { recipe: Recipe; hasCommand: boolean }

export const stageStates = (
  job: Job,
  view: JobView,
  { recipe, hasCommand }: StageFacts
): Array<{ stage: JobStage; state: StageState }> => {
  // An order to fix something comes from the user too, in a recipe that never sends work back by itself.
  const stages = view.stage === 'fix' && !hasStage(recipe, 'fix') ? [...recipe.stages, 'fix' as const] : recipe.stages
  const at = view.stage === null ? -1 : stages.indexOf(view.stage)
  const stateOf = (stage: JobStage, index: number): StageState => {
    if (stage === 'check' && !hasCommand && job.check === null) return 'skipped'
    if (index === at) return view.group === 'needsYou' ? 'stuck' : 'now'
    return (view.column === 'done' || index < at) && hasRun(job, stage) ? 'done' : 'ahead'
  }
  return stages.map((stage, index) => ({ stage, state: stateOf(stage, index) }))
}

// Which rule left a finished job for the user, where jobs are merged by themselves.
const leftBy = (job: Job, view: JobView, rules: LandRules) => {
  if (rules.mode === 'ask' || view.reason?.kind !== 'handedIn' || job.work === null) return null
  const why = whyNotAlone(job, rules)
  // The line about the results says these two already.
  return why?.kind === 'notChecked' || why?.kind === 'notReviewed' ? null : why
}

export type JobNote = {
  kind: 'result' | 'checkInputs' | 'notAlone' | 'onBase' | 'overlap' | 'askedBy' | 'textBy' | 'addedBy'
  // Which result it is, where it is one.
  id: string
  text: string
  isWarning: boolean
}

type NoteFacts = { rules: LandRules; overlaps: ReadonlyArray<Overlap> | undefined }

// What a card says besides where the job stands: who made it, what was checked, and what may clash.
export const jobNotes = (job: Job, view: JobView, { rules, overlaps }: NoteFacts): Array<JobNote> => {
  const { source, change, phase, textBy } = job
  const isFinished = view.group === 'finished'
  const isHandedIn = view.group === 'toReview' && phase.kind === 'handedIn'
  const base = change?.isOnBase && !isFinished ? (job.work?.base ?? null) : null
  const asker = isFinished || view.reason?.kind === 'checkAsks' ? null : outsiderName(job)
  const maker = source?.kind === 'agent' && view.column === 'pending' ? source.title : null
  const hasChangedCheck = !isFinished && (change?.inputs.length ?? 0) > 0
  const why = leftBy(job, view, rules)
  const alone = why && notAloneLabel(why)
  const writer = isFinished || asker !== null || why?.kind === 'textBy' ? null : textBy
  const overlap = overlaps?.[0]
  const note = (kind: JobNote['kind'], text: string | null, isWarning = false): Array<JobNote> =>
    text === null ? [] : [{ kind, id: kind, text, isWarning }]
  return [
    ...(isHandedIn
      ? resultLines(job, rules.recipe).map(({ id, text, isProblem }) => ({
          kind: 'result' as const,
          id,
          text,
          isWarning: isProblem
        }))
      : []),
    ...note('checkInputs', hasChangedCheck ? t`Changed what the check depends on` : null, true),
    ...note('notAlone', alone === null ? null : t`Not merged by itself: ${alone}`),
    ...note('onBase', base === null ? null : t`Its commits are on ${base} already`, true),
    ...note('overlap', overlap ? overlapText(overlap) : null),
    ...note('askedBy', asker === null ? null : t`Asked for by ${asker}`),
    ...note('textBy', writer === null ? null : t`Text by ${writer}`),
    ...note('addedBy', maker === null ? null : t`Added by the agent of “${maker}”`)
  ]
}
