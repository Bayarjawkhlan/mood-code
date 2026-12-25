import { MAX_JOB_LIST_CHARS, MAX_NEW_JOBS } from '@mood-code/protocol'
import type { CommandOf, JobEdit, JobInput, JobWhen, ModelPick, Outcome } from '@mood-code/protocol'
import { BUILT_IN_RECIPES, JOB_KINDS, KIND_HINTS, KIND_LABELS, LIMIT_RANGE } from '@/features/jobs/constants'
import { lookAgain } from '@/features/jobs/gatekeeper'
import { canFlipKind } from '@/features/jobs/kinds'
import { jobsInText } from '@/features/jobs/lists'
import { findJob } from '@/features/jobs/now'
import { recipeHint } from '@/features/jobs/recipes'
import { readsOnly } from '@/features/jobs/runner'
import { jobOfThread, useJobs } from '@/features/jobs/store'
import { EVENING_HOUR, MORNING_HOUR, nextAt } from '@/features/jobs/times'
import type { Job, JobDraft, QueuePlan } from '@/features/jobs/types'
import {
  adoptThread,
  boardIsFull,
  copyDraft,
  defaultProjectId,
  draftOfJob,
  dropHowQuestion,
  emptyDraft,
  followUpDrafts,
  jobProjects,
  keepReview,
  mayStop,
  offersAuto,
  planAfterAll,
  pointsOf,
  putJobs,
  queueAs,
  remembersReview,
  saveJob,
  usualPlan,
  waitsForItself,
  wavesFor
} from '@/features/jobs/utils'
import { useProviders } from '@/features/models/store'
import type { ModelChoice } from '@/features/models/types'
import { projectThreadChoice } from '@/features/threads/utils'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import { actOnJob, handleMergesCommand, keepUndo, previewJob, undoMove } from './job-acts'
import { handleBoardCommand, readJob, recipeName } from './job-board'
import { handleJobReading } from './job-changes'
import { jobEditProblem, jobInputProblem, whenProblem } from './job-input'
import { standingOf } from './job-looks'
import { errorText, failure, localThread, noProject, noThread, ok } from './lookup'
import { choiceFromPick } from './new-thread'

export type JobCommand = CommandOf<
  | 'getJobBoard'
  | 'listFinishedJobs'
  | 'searchJobs'
  | 'getJob'
  | 'getJobReport'
  | 'getJobChanges'
  | 'getJobChangePatch'
  | 'getJobOptions'
  | 'readJobList'
  | 'addJobs'
  | 'addJobFromThread'
  | 'addJobFollowUps'
  | 'copyJob'
  | 'editJob'
  | 'getJobWhen'
  | 'queueJob'
  | 'previewJob'
  | 'actOnJob'
  | 'undoJobMove'
  | 'previewJobsMerge'
  | 'mergeJobs'
  | 'cancelJobsMerge'
  | 'undoJobsMerge'
  | 'keepJobsMerge'
  | 'setJobFactory'
  | 'dismissJobsAway'
>

const store = () => useJobs.getState()

const noJob = () => failure('notFound', 'That job is no longer on the board.')

const boardFull = () => failure('invalidState', boardIsFull())

// Jobs run on this computer, in projects the desktop offers for them.
export const jobProject = (projectId: string): Project | Outcome => {
  const { projects } = useWorkspace.getState()
  const usable = jobProjects(projects).find((project) => project.id === projectId)
  if (usable) return usable
  return projects.some((project) => project.id === projectId)
    ? failure('invalidState', 'A job can only be in a project that is open on this computer itself.')
    : noProject(projectId)
}

const choiceOf = (pick: ModelPick, projectId: ProjectId | null, current: ModelChoice | null) => {
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === projectId) ?? null
  return choiceFromPick(current ?? projectThreadChoice(project, Date.now()), pick, useProviders.getState().instances)
}

const noModel = () => failure('badRequest', 'That model is not available on this computer.')

// Making

const draftOf = (input: JobInput): JobDraft | Outcome => {
  const problem = jobInputProblem(input, store().recipes)
  if (problem !== null) return failure('badRequest', problem)
  const projectId = input.projectId ?? defaultProjectId()
  if (projectId === null) return failure('invalidState', 'Open a project on the computer first.')
  const project = jobProject(projectId)
  if ('status' in project) return project
  const choice = input.choice ? choiceOf(input.choice, project.id, null) : null
  if (input.choice && !choice) return noModel()
  const empty = emptyDraft(project.id)
  return {
    ...empty,
    title: input.title,
    description: input.description ?? '',
    images: (input.images ?? []).map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 })),
    doneWhen: pointsOf(input.doneWhen ?? []),
    recipe: input.recipe ?? empty.recipe,
    ...(input.kind && { kind: input.kind, kindBy: 'user' as const }),
    wantsReview: input.review ?? empty.wantsReview,
    choice
  }
}

const addJobs = (inputs: ReadonlyArray<JobInput>): Outcome => {
  if (inputs.length === 0) return failure('badRequest', 'There is no job to add.')
  if (inputs.length > MAX_NEW_JOBS) return failure('badRequest', `Add at most ${MAX_NEW_JOBS} jobs at once.`)
  const drafts: Array<JobDraft> = []
  for (const input of inputs) {
    const draft = draftOf(input)
    if ('status' in draft) return draft
    drafts.push(draft)
  }
  const jobs = putJobs(drafts)
  if (jobs === null) return boardFull()
  inputs.forEach((input, index) => {
    const draft = drafts[index]
    if (draft && input.review !== undefined) keepReview(draft, remembersReview(draft.projectId))
  })
  return ok({ type: 'addJobs', jobIds: jobs.map((job) => job.id) })
}

const addFromThread = (threadId: string): Outcome => {
  const thread = localThread(threadId)
  if (!thread) return noThread(threadId)
  const job = jobOfThread(threadId) ?? adoptThread(threadId)
  return job
    ? ok({ type: 'addJobFromThread', jobId: job.id })
    : failure('invalidState', 'Only a thread in a project on this computer can become a job.')
}

const addFollowUps = (job: Job, { at, picks }: CommandOf<'addJobFollowUps'>): Outcome => {
  const handIn = job.handIn ?? job.lastHandIn
  if (handIn?.at !== at) return failure('invalidState', 'The job was handed in again. Read it first.')
  const titles = [...new Set(picks)].map((pick) => handIn.followUps[pick])
  if (titles.length === 0 || titles.length < picks.length || !titles.every((title) => title !== undefined)) {
    return failure('badRequest', 'Pick follow-ups from the list.')
  }
  const jobs = putJobs(followUpDrafts(job, titles))
  return jobs === null ? boardFull() : ok({ type: 'addJobFollowUps', jobIds: jobs.map(({ id }) => id) })
}

const copy = (job: Job): Outcome => {
  const [made] = putJobs([copyDraft(job)]) ?? []
  return made ? ok({ type: 'copyJob', jobId: made.id }) : boardFull()
}

// Changing

// What a job that has begun no longer takes, as its editor on the desktop shows it.
const fixedProblem = ({ job, view }: NonNullable<ReturnType<typeof standingOf>>, edit: JobEdit) => {
  if (edit.projectId !== undefined && edit.projectId !== job.projectId && job.threadId !== null) {
    return 'A job with a thread stays in its project.'
  }
  if (edit.kind !== undefined && !canFlipKind({ ...job, recipe: edit.recipe ?? job.recipe })) {
    return 'The kind of this job is no longer yours to pick.'
  }
  return (edit.choice !== undefined || edit.usualChoice === true) && view.isOpen
    ? 'Pick another model once its agent has stopped.'
    : null
}

const editJob = ({ jobId, edit }: CommandOf<'editJob'>): Outcome => {
  const standing = standingOf(jobId)
  if (!standing) return noJob()
  const { job } = standing
  const wrong = jobEditProblem(edit, { job, own: store().recipes })
  if (wrong !== null) return failure('badRequest', wrong)
  const fixed = fixedProblem(standing, edit)
  if (fixed !== null) return failure('invalidState', fixed)
  const project = edit.projectId === undefined ? null : jobProject(edit.projectId)
  if (project && 'status' in project) return project
  const projectId = project?.id ?? job.projectId
  const choice = edit.choice ? choiceOf(edit.choice, projectId, job.choice) : null
  if (edit.choice && !choice) return noModel()
  const known = draftOfJob(job)
  const draft: JobDraft = {
    ...known,
    projectId,
    title: edit.title ?? known.title,
    description: edit.description ?? known.description,
    recipe: edit.recipe ?? known.recipe,
    ...(edit.kind && { kind: edit.kind, kindBy: 'user' as const }),
    wantsReview: edit.review ?? known.wantsReview,
    choice: edit.usualChoice === true ? null : (choice ?? known.choice),
    doneWhen: edit.points?.map(({ id, text }) => ({ id: id ?? newId(), text })) ?? known.doneWhen
  }
  if (!saveJob(jobId, draft)) return failure('invalidState', waitsForItself())
  if (edit.review !== undefined) keepReview(draft, known.wantsReview)
  return ok({ type: 'editJob' })
}

// When

const planOf = (when: JobWhen, job: Job): QueuePlan => {
  switch (when.type) {
    case 'room':
      return { wave: job.wave ?? usualPlan(job).wave ?? 1, after: job.after, startAt: null }
    case 'wave':
      return { wave: when.wave, after: job.after, startAt: null }
    case 'after':
      return planAfterAll(job, when.jobIds)
    case 'at':
      return { wave: null, after: [], startAt: when.at }
  }
}

const getWhen = (job: Job): Outcome => {
  const { jobs, views, landModes } = store()
  const now = Date.now()
  const wave = job.wave ?? usualPlan(job).wave ?? 1
  const waves = wavesFor(job, { jobs, views })
  return ok({
    type: 'getJobWhen',
    when: {
      wave,
      nextWave: waves.find((one) => one.wave > wave)?.wave ?? null,
      waves: waves.map(({ isNew, ...one }) => ({ ...one, new: isNew })),
      wavesNeedMerge: (landModes[job.projectId ?? ''] ?? 'ask') === 'ask',
      after: job.after,
      startAt: job.startAt,
      evening: nextAt(EVENING_HOUR, now),
      morning: nextAt(MORNING_HOUR, now),
      mayAsk: !readsOnly(job) && mayStop(job),
      canRunOnAuto: offersAuto(job)
    }
  })
}

const queueJob = ({ jobId, when, runsOnAuto = false }: CommandOf<'queueJob'>): Outcome => {
  const standing = standingOf(jobId)
  if (!standing) return noJob()
  const { job, actions, board } = standing
  if (!actions.includes('queue') && !actions.includes('when')) {
    return failure('invalidState', 'Only a job that has not begun can be put in the queue.')
  }
  const open = new Set(store().jobs.flatMap(({ id }) => (board.views.get(id)?.group === 'finished' ? [] : [id])))
  const usual = job.wave ?? usualPlan(job).wave ?? 1
  const waves = [usual, ...wavesFor(job, { jobs: store().jobs, views: board.views }).map(({ wave }) => wave)]
  const problem = whenProblem(when, { jobId, now: Date.now(), waves, open })
  if (problem !== null) return failure('badRequest', problem)
  if (runsOnAuto && !offersAuto(job)) {
    return failure('invalidState', 'This job cannot be put on Auto. Change its access on the computer.')
  }
  dropHowQuestion(jobId)
  // As it was before the desktop asked, or its undo would bring that question's place back.
  const before = findJob(jobId) ?? job
  const moved = queueAs(before, planOf(when, before), { runsOnAuto })
  return moved ? ok({ type: 'queueJob', undoId: keepUndo(moved) }) : failure('invalidState', waitsForItself())
}

// The factory

const setFactory = ({ paused, total, perProject }: CommandOf<'setJobFactory'>): Outcome => {
  const { limits, setLimits, setPaused } = store()
  if (paused === undefined && total === undefined && perProject === undefined) {
    return failure('badRequest', 'Nothing to change.')
  }
  const { min, max } = LIMIT_RANGE
  const isWithin = (value: number, most: number) => Number.isInteger(value) && value >= min && value <= most
  if (
    (total !== undefined && !isWithin(total, max)) ||
    (perProject !== undefined && !isWithin(perProject, total ?? limits.total))
  ) {
    return failure('badRequest', `Between ${min} and ${max} jobs run at once, and never more in one project.`)
  }
  if (total !== undefined || perProject !== undefined) {
    setLimits({ ...(total !== undefined && { total }), ...(perProject !== undefined && { perProject }) })
  }
  if (paused !== undefined) setPaused(paused)
  return ok({ type: 'setJobFactory' })
}

const getOptions = (): Outcome => {
  const projectId = defaultProjectId()
  const { recipes, checks } = store()
  const runsCheck = projectId === null || checks[projectId] !== undefined
  return ok({
    type: 'getJobOptions',
    projectId,
    recipes: [...BUILT_IN_RECIPES, ...recipes].map((recipe) => ({
      id: recipe.id,
      label: recipeName(recipe),
      hint: recipeHint(recipe, { translate, runsCheck })
    })),
    kinds: JOB_KINDS.map((kind) => ({
      kind,
      label: translate(KIND_LABELS[kind]),
      hint: translate(KIND_HINTS[kind])
    }))
  })
}

const readList = (text: string): Outcome =>
  text.length > MAX_JOB_LIST_CHARS
    ? failure('badRequest', 'That list is too long.')
    : ok({ type: 'readJobList', jobs: jobsInText(text) })

const getJob = async (jobId: string): Promise<Outcome> => {
  // As when its panel opens: whether the files are still the ones the check and the review saw.
  await lookAgain(jobId)
  const job = readJob(jobId)
  return job ? ok({ type: 'getJob', job }) : noJob()
}

const run = async (command: JobCommand): Promise<Outcome> => {
  switch (command.type) {
    case 'getJobBoard':
    case 'listFinishedJobs':
    case 'searchJobs':
      return handleBoardCommand(command)
    case 'getJob':
      return getJob(command.jobId)
    case 'getJobOptions':
      return getOptions()
    case 'readJobList':
      return readList(command.text)
    case 'addJobs':
      return addJobs(command.jobs)
    case 'addJobFromThread':
      return addFromThread(command.threadId)
    case 'editJob':
      return editJob(command)
    case 'queueJob':
      return queueJob(command)
    case 'previewJob':
      return previewJob(command)
    case 'actOnJob':
      return actOnJob(command)
    case 'undoJobMove':
      return undoMove(command.undoId)
    case 'previewJobsMerge':
    case 'mergeJobs':
    case 'cancelJobsMerge':
    case 'undoJobsMerge':
    case 'keepJobsMerge': {
      const project = jobProject(command.projectId)
      return 'status' in project ? project : handleMergesCommand(command)
    }
    case 'setJobFactory':
      return setFactory(command)
    case 'dismissJobsAway':
      store().endAway(Date.now())
      return ok({ type: 'dismissJobsAway' })
    case 'getJobReport':
    case 'getJobChanges':
    case 'getJobChangePatch':
    case 'addJobFollowUps':
    case 'copyJob':
    case 'getJobWhen': {
      const job = findJob(command.jobId)
      if (!job) return noJob()
      if (command.type === 'addJobFollowUps') return addFollowUps(job, command)
      if (command.type === 'copyJob') return copy(job)
      if (command.type === 'getJobWhen') return getWhen(job)
      return handleJobReading(command, job)
    }
  }
}

export const handleJobCommand = async (command: JobCommand): Promise<Outcome> => {
  try {
    return await run(command)
  } catch (error) {
    return failure('invalidState', errorText(error))
  }
}
