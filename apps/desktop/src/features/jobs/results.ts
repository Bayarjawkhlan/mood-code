import { t } from '@lingui/core/macro'
import type { CheckInput } from '@/lib/ipc'
import { hasStage, isAuto } from './recipes'
import type { Job, Recipe } from './types'

export type ResultState = 'passed' | 'failed' | 'missing' | 'old'

type Judged = Pick<Job, 'change' | 'check' | 'review' | 'handIn'>

type Handed = Judged & Pick<Job, 'isReadOnly' | 'report'>

const isOld = (result: { at: number; tree: string | null }, { change, handIn }: Judged) =>
  (change !== null && change.tree !== result.tree) || (handIn !== null && result.at < handIn.at)

export const checkState = (job: Judged): ResultState => {
  const { check } = job
  if (check === null || check.outcome === 'broken') return 'missing'
  if (isOld(check, job)) return 'old'
  return check.outcome === 'passed' ? 'passed' : 'failed'
}

export const reviewState = (job: Judged): ResultState => {
  const { review } = job
  if (review === null || review.verdict === null || review.verdict === 'none') return 'missing'
  if (isOld(review, job)) return 'old'
  return review.verdict === 'pass' ? 'passed' : 'failed'
}

export type ResultLine = { id: string; text: string; isProblem: boolean }

export const checkLine = (job: Judged, recipe: Recipe): ResultLine => {
  switch (checkState(job)) {
    case 'passed':
      return { id: 'check', text: t`Check passed`, isProblem: false }
    case 'failed':
      return { id: 'check', text: t`Check failed`, isProblem: true }
    case 'missing':
      return { id: 'check', text: t`Not checked`, isProblem: hasStage(recipe, 'check') }
    case 'old':
      return { id: 'check', text: t`Changed since the check`, isProblem: true }
  }
}

export const reviewLine = (job: Judged, recipe: Recipe): ResultLine => {
  const by = job.review?.by ?? ''
  switch (reviewState(job)) {
    case 'passed':
      return { id: 'review', text: t`Reviewed by ${by}`, isProblem: false }
    case 'failed':
      return { id: 'review', text: t`The review asks for changes`, isProblem: true }
    case 'missing':
      return { id: 'review', text: t`Not reviewed`, isProblem: hasStage(recipe, 'review') }
    case 'old':
      return { id: 'review', text: t`Changed since the review`, isProblem: true }
  }
}

// What stands behind work that waits for the user, in a few words each.
export const resultLines = (job: Handed, recipe: Recipe): Array<ResultLine> => {
  // With no changed file there is nothing to check or review, and a line about it would read like something is missing.
  const isAnswer = job.isReadOnly || (job.change?.kind === 'research' && isAuto(recipe))
  return [
    ...(job.report === null ? [] : [{ id: 'report', text: t`Report`, isProblem: false }]),
    ...(isAnswer ? [] : [checkLine(job, recipe), reviewLine(job, recipe)])
  ]
}

export const inputLabel = ({ why }: CheckInput) => {
  switch (why) {
    case 'script':
      return t`Its scripts changed`
    case 'config':
      return t`Its settings changed`
    case 'named':
      return t`The command runs this file`
    case 'testDeleted':
      return t`A test was deleted`
    case 'testSkipped':
      return t`A test is skipped`
  }
}
