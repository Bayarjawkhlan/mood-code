import {
  MAX_JOB_IMAGES,
  MAX_JOB_POINTS,
  MAX_JOB_POINT_CHARS,
  MAX_JOB_TEXT_CHARS,
  MAX_JOB_TITLE_CHARS,
  MAX_JOB_WAITS_FOR
} from '@mood-code/protocol'
import type { JobEdit, JobInput, JobPointInput, JobWhen } from '@mood-code/protocol'
import { BUILT_IN_RECIPES, JOB_KINDS, MAX_WAVE } from '@/features/jobs/constants'
import type { Job, JobCheck, JobKind, Recipe } from '@/features/jobs/types'
import { MAX_SNOOZE_MS } from './constants'
import { validImages } from './new-thread'

// What a phone may send about a job. Each check answers with the problem, or null.

const titleProblem = (title: string) => {
  if (title.trim() === '') return 'A job needs a title.'
  return title.length > MAX_JOB_TITLE_CHARS ? `A title has at most ${MAX_JOB_TITLE_CHARS} characters.` : null
}

const textProblem = (text: string) =>
  text.length > MAX_JOB_TEXT_CHARS ? `A description has at most ${MAX_JOB_TEXT_CHARS} characters.` : null

const pointsProblem = (points: ReadonlyArray<string>) => {
  if (points.length > MAX_JOB_POINTS) return `A job has at most ${MAX_JOB_POINTS} points.`
  if (points.some((point) => point.trim() === '')) return 'A point needs a text.'
  return points.some((point) => point.length > MAX_JOB_POINT_CHARS)
    ? `A point has at most ${MAX_JOB_POINT_CHARS} characters.`
    : null
}

const recipeProblem = (recipe: string | undefined, own: ReadonlyArray<Recipe>) =>
  recipe === undefined || [...BUILT_IN_RECIPES, ...own].some(({ id }) => id === recipe) ? null : 'No such recipe.'

const kindProblem = (kind: JobKind | undefined) =>
  kind === undefined || JOB_KINDS.includes(kind) ? null : 'No such kind of job.'

export const jobInputProblem = (input: JobInput, own: ReadonlyArray<Recipe>) => {
  const images = input.images ?? []
  if (images.length > MAX_JOB_IMAGES) return `A job takes at most ${MAX_JOB_IMAGES} images.`
  if (!validImages(images)) return 'Only images can be attached.'
  return (
    titleProblem(input.title) ??
    textProblem(input.description ?? '') ??
    pointsProblem(input.doneWhen ?? []) ??
    recipeProblem(input.recipe, own) ??
    kindProblem(input.kind)
  )
}

const pointIdsProblem = (points: ReadonlyArray<JobPointInput>, known: ReadonlyArray<JobCheck>) => {
  const ids = points.flatMap((point) => point.id ?? [])
  if (new Set(ids).size < ids.length) return 'The same point is in the list twice.'
  return ids.every((id) => known.some((point) => point.id === id)) ? null : 'One of these points is gone.'
}

export const jobEditProblem = (
  edit: JobEdit,
  { job, own }: { job: Pick<Job, 'doneWhen'>; own: ReadonlyArray<Recipe> }
) => {
  if (Object.keys(edit).length === 0) return 'Nothing to change.'
  if (edit.usualChoice === true && edit.choice !== undefined) return 'Pick a model or the usual one, not both.'
  return (
    (edit.title === undefined ? null : titleProblem(edit.title)) ??
    textProblem(edit.description ?? '') ??
    pointsProblem((edit.points ?? []).map((point) => point.text)) ??
    pointIdsProblem(edit.points ?? [], job.doneWhen) ??
    recipeProblem(edit.recipe, own) ??
    kindProblem(edit.kind)
  )
}

type WhenFacts = {
  jobId: string
  now: number
  waves: ReadonlyArray<number>
  // Jobs that are not finished.
  open: ReadonlySet<string>
}

// A phone's clock may be behind, and the user takes a moment to press the button.
const LATE_MS = 5 * 60 * 1000

export const whenProblem = (when: JobWhen, { jobId, now, waves, open }: WhenFacts) => {
  switch (when.type) {
    case 'room':
      return null
    case 'wave':
      return Number.isInteger(when.wave) && when.wave <= MAX_WAVE && waves.includes(when.wave)
        ? null
        : 'There is no such wave.'
    case 'after': {
      const ids = new Set(when.jobIds)
      if (ids.size === 0) return 'Pick a job to wait for.'
      if (when.jobIds.length > MAX_JOB_WAITS_FOR) return `A job waits for at most ${MAX_JOB_WAITS_FOR} others.`
      if (ids.size < when.jobIds.length) return 'The same job is in the list twice.'
      if (ids.has(jobId)) return 'A job cannot wait for itself.'
      return when.jobIds.every((id) => open.has(id)) ? null : 'One of these jobs is finished or gone.'
    }
    case 'at':
      if (!Number.isSafeInteger(when.at)) return 'That is no time.'
      if (when.at < now - LATE_MS) return 'That time has passed.'
      return when.at > now + MAX_SNOOZE_MS ? 'Pick a time in the next year.' : null
  }
}
