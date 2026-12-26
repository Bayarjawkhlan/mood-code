import {
  type JobDetail,
  type JobEdit,
  type JobInput,
  type JobKind,
  MAX_JOB_POINTS,
  type ModelPick
} from '@mood-code/protocol'

import { type PickedImage, promptImages } from '@/lib/pick-images'

// `key` names the row on the phone; `id` is the desktop's, and a new point has none.
export type FormPoint = { key: string; id?: string; text: string }

// Null is "as the desktop would do it": it is not sent, so the desktop decides.
export type JobForm = {
  title: string
  text: string
  projectId: string | null
  kind: JobKind | null
  recipe: string | null
  review: boolean | null
  choice: ModelPick | null
  points: FormPoint[]
  images: PickedImage[]
}

export function emptyForm(projectId: string | null): JobForm {
  return {
    title: '',
    text: '',
    projectId,
    kind: null,
    recipe: null,
    review: null,
    choice: null,
    points: [],
    images: []
  }
}

export function formOf(detail: JobDetail): JobForm {
  const { card, description, recipe, reviewWanted, choice, points } = detail
  return {
    title: card.title,
    text: description,
    projectId: card.projectId,
    kind: card.kind,
    recipe,
    review: reviewWanted,
    choice,
    points: points.map(({ id, text }) => ({ key: id, id, text })),
    images: []
  }
}

const written = (points: readonly FormPoint[]) =>
  points.map((point) => ({ ...point, text: point.text.trim() })).filter(({ text }) => text !== '')

export function jobInput(form: JobForm): JobInput {
  const { projectId, kind, recipe, review, choice, images } = form
  const text = form.text.trim()
  const points = written(form.points)
  return {
    title: form.title.trim(),
    ...(text !== '' && { description: text }),
    ...(projectId !== null && { projectId }),
    ...(recipe !== null && { recipe }),
    ...(kind !== null && { kind }),
    ...(review !== null && { review }),
    ...(choice !== null && { choice }),
    ...(points.length > 0 && { doneWhen: points.map((point) => point.text) }),
    ...(images.length > 0 && { images: promptImages(images) })
  }
}

const samePick = (a: ModelPick | null, b: ModelPick | null) =>
  a === b || (a?.providerId === b?.providerId && a?.model === b?.model && a?.effort === b?.effort)

// Only what changed, or null when nothing did: the desktop refuses some fields once a job has begun.
export function jobEdit(form: JobForm, detail: JobDetail): JobEdit | null {
  const before = formOf(detail)
  const points = written(form.points)
  const samePoints =
    points.length === before.points.length &&
    points.every(({ id, text }, index) => id === before.points[index]?.id && text === before.points[index]?.text)
  const edit: JobEdit = {
    ...(form.title.trim() !== before.title && { title: form.title.trim() }),
    // The end of a text that was cut short for the phone would be lost.
    ...(form.text.trim() !== before.text.trim() && !detail.descriptionTruncated && { description: form.text.trim() }),
    ...(form.projectId !== null && form.projectId !== before.projectId && { projectId: form.projectId }),
    ...(form.recipe !== null && form.recipe !== before.recipe && { recipe: form.recipe }),
    ...(form.kind !== null && form.kind !== before.kind && { kind: form.kind }),
    ...(form.review !== null && form.review !== before.review && { review: form.review }),
    ...(samePick(form.choice, before.choice)
      ? {}
      : form.choice === null
        ? { usualChoice: true }
        : { choice: form.choice }),
    ...(!samePoints && { points: points.map(({ id, text }) => ({ ...(id !== undefined && { id }), text })) })
  }
  return Object.keys(edit).length === 0 ? null : edit
}

export const canAddPoint = (form: Pick<JobForm, 'points'>) => form.points.length < MAX_JOB_POINTS
