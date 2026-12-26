import { i18n } from '@lingui/core'
import { DEFAULT_FINISHED_JOBS, MAX_FINISHED_JOBS, MAX_JOB_SEARCH_CHARS } from '@mood-code/protocol'
import type {
  CommandOf,
  Event,
  JobBoardState,
  JobCard,
  JobDetail,
  JobLandingBranch,
  JobProject,
  Outcome
} from '@mood-code/protocol'
import { awayReport } from '@/features/jobs/away'
import { matchesSearch } from '@/features/jobs/board'
import { runningCount } from '@/features/jobs/engine'
import { landModeLabel, landProblemLabel } from '@/features/jobs/labels'
import { isMergeShown, jobsOnNight, landsAsIs, mergingIn, nightsWithJobs, readyToLand } from '@/features/jobs/landing'
import { findThread } from '@/features/jobs/now'
import { builtInLabel, recipeOf } from '@/features/jobs/recipes'
import { changeRange } from '@/features/jobs/review'
import { sharedProjects } from '@/features/jobs/runner'
import { useJobs } from '@/features/jobs/store'
import type { Job, JobView, Recipe } from '@/features/jobs/types'
import { jobProjects, remembersReview, stopsUnwatched } from '@/features/jobs/utils'
import { useProviders } from '@/features/models/store'
import { choiceLabel } from '@/features/models/utils'
import { useSettings } from '@/features/settings/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Project, Thread } from '@/features/workspace/types'
import { translate } from '@/lib/i18n'
import { JOBS_SHOWN_MAX, JOB_CARDS_MAX, JOB_CARDS_PER_EVENT, JOB_CHECK_MS } from './constants'
import { compareCards, toAway, toCounts, toFactoryView, toJobCard, toJobDetail, toMergeRecord } from './job-views'
import type { JobCardFacts } from './job-views'
import { failure, ok } from './lookup'

const store = () => useJobs.getState()

type Placed = { job: Job; view: JobView }

const placedJobs = (): Array<Placed> => {
  const { jobs, views } = store()
  return jobs.flatMap((job) => {
    const view = views.get(job.id)
    return view ? [{ job, view }] : []
  })
}

const cardFacts = ({ job, view }: Placed, thread: Thread | undefined, now: number): JobCardFacts => {
  const { landModes, checks, recipes, overlaps, liveFacts } = store()
  const { instances, catalogs } = useProviders.getState()
  const { projectId } = job
  const choice = thread?.choice ?? job.choice
  const agent = thread?.agent ?? instances.find((instance) => instance.id === choice?.instanceId)?.kind ?? null
  return {
    rules: {
      mode: projectId === null ? 'ask' : (landModes[projectId] ?? 'ask'),
      command: projectId === null ? null : (checks[projectId]?.command ?? null),
      recipe: recipeOf(job, recipes)
    },
    overlaps: overlaps.get(job.id),
    facts: liveFacts.get(job.id) ?? job.facts,
    agent,
    model: choice ? choiceLabel(choice, catalogs[choice.instanceId]?.models) : null,
    hasThread: thread !== undefined,
    mayAsk: stopsUnwatched(job, view),
    now
  }
}

const cardOf = (placed: Placed, thread: Thread | undefined, now: number) =>
  toJobCard(placed.job, placed.view, cardFacts(placed, thread, now))

const cardsOf = (placed: ReadonlyArray<Placed>) => {
  const now = Date.now()
  return placed.map((one) => cardOf(one, findThread(one.job.threadId), now)).toSorted(compareCards)
}

export const recipeName = (recipe: Recipe) => {
  const label = builtInLabel(recipe.id)
  return label ? translate(label) : recipe.name
}

const titleOf = (jobId: string) => store().jobs.find((job) => job.id === jobId)?.title

const detailOf = (job: Job, view: JobView): JobDetail => {
  const known = cardFacts({ job, view }, findThread(job.threadId), Date.now())
  return toJobDetail(job, view, {
    known,
    recipeLabel: recipeName(known.rules.recipe),
    hasChanges: changeRange(job) !== null,
    hasReviewThread: job.review !== null && findThread(job.review.threadId) !== undefined,
    titleOf
  })
}

const landingBranchesOf = (projectId: string): Array<JobLandingBranch> => {
  const { nights, jobs } = store()
  return nightsWithJobs(projectId, nights, jobs).map((night) => {
    const problem = night.finish?.problem ?? null
    return {
      branch: night.branch,
      base: night.base,
      jobs: jobsOnNight(night, jobs).length,
      merging: night.finish !== null && problem === null,
      problem: problem && landProblemLabel(problem, night.base)
    }
  })
}

const projectView = ({ id }: Project, shared: ReadonlySet<string>, now: number): JobProject => {
  const { landModes, checks, jobs, merges, views } = store()
  const mode = landModes[id] ?? 'ask'
  const ready = readyToLand(id, views)
  const merging = mergingIn(id, jobs)
  const record = merges[id]
  return {
    projectId: id,
    mode,
    modeLabel: landModeLabel(mode),
    hasCheck: checks[id] !== undefined,
    review: remembersReview(id),
    sharesFolder: shared.has(id),
    ready: ready.length,
    canMergeAll: !merging && ready.length > 1 && ready.some((job) => !landsAsIs(job)),
    merging: merging ? { jobId: merging.id, title: merging.title } : null,
    landingBranches: landingBranchesOf(id),
    lastMerge: isMergeShown(record, now) ? toMergeRecord(record, titleOf) : null
  }
}

const awayNow = (now: number) => {
  const { awayFrom, jobs, views, nights } = store()
  if (awayFrom === null) return null
  const { threads } = useWorkspace.getState()
  return toAway(awayFrom, awayReport({ from: awayFrom, now, jobs, views, nights, threads }), now)
}

const boardState = (now: number): JobBoardState => {
  const { views, factory, isPaused, limits } = store()
  const shared = sharedProjects()
  return {
    factory: toFactoryView({ factory, isPaused, limits, running: runningCount(views), now }),
    counts: toCounts(views.values()),
    projects: jobProjects(useWorkspace.getState().projects).map((project) => projectView(project, shared, now)),
    away: awayNow(now)
  }
}

const isFinished = ({ view }: Placed) => view.group === 'finished'

// Reading

const getBoard = (): Outcome => {
  const placed = placedJobs()
  const open = cardsOf(placed.filter((one) => !isFinished(one)))
  const finished = cardsOf(placed.filter(isFinished)).slice(0, DEFAULT_FINISHED_JOBS)
  return ok({
    type: 'getJobBoard',
    state: boardState(Date.now()),
    cards: [...open.slice(0, JOB_CARDS_MAX), ...finished],
    omitted: Math.max(0, open.length - JOB_CARDS_MAX)
  })
}

const isIn = (projectId: string | undefined) => (one: Placed) =>
  projectId === undefined || one.job.projectId === projectId

const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0

const listFinished = ({ offset, projectId, limit }: CommandOf<'listFinishedJobs'>): Outcome => {
  const wanted = limit ?? DEFAULT_FINISHED_JOBS
  if (!isCount(offset) || !isCount(wanted) || wanted === 0) return failure('badRequest', 'That is no page.')
  const end = offset + Math.min(wanted, MAX_FINISHED_JOBS)
  const cards = cardsOf(placedJobs().filter(isFinished).filter(isIn(projectId)))
  return ok({ type: 'listFinishedJobs', cards: cards.slice(offset, end), hasMore: cards.length > end })
}

const searchJobs = ({ text, projectId }: CommandOf<'searchJobs'>): Outcome => {
  if (text.length > MAX_JOB_SEARCH_CHARS) return failure('badRequest', 'That search is too long.')
  const found = placedJobs()
    .filter(isIn(projectId))
    .filter(({ job }) => matchesSearch([job.title, job.description], text))
  // What is still open comes first.
  const cards = [...cardsOf(found.filter((one) => !isFinished(one))), ...cardsOf(found.filter(isFinished))]
  return ok({
    type: 'searchJobs',
    cards: cards.slice(0, MAX_FINISHED_JOBS),
    hasMore: cards.length > MAX_FINISHED_JOBS
  })
}

// Every version of a job that phones were given, by its id: two phones can hold different ones. A job goes out of the
// list when its phones are told to ask again. Its card is not part of it, because that is sent by itself.
const shownJobs = new Map<string, ReadonlySet<string>>()

// No job reads like this, so the next check tells the phones to ask again.
const LET_GO: ReadonlySet<string> = new Set([''])

const versionOf = ({ card: _card, ...rest }: JobDetail) => JSON.stringify(rest)

export const readJob = (jobId: string): JobDetail | null => {
  const found = placedJobs().find(({ job }) => job.id === jobId)
  if (!found) return null
  const detail = detailOf(found.job, found.view)
  const versions = new Set([...(shownJobs.get(jobId) ?? []), versionOf(detail)])
  shownJobs.delete(jobId)
  shownJobs.set(jobId, versions)
  const over = Math.max(0, shownJobs.size - JOBS_SHOWN_MAX)
  for (const oldest of [...shownJobs.keys()].slice(0, over)) shownJobs.set(oldest, LET_GO)
  return detail
}

export const handleBoardCommand = (command: CommandOf<'getJobBoard' | 'listFinishedJobs' | 'searchJobs'>): Outcome => {
  switch (command.type) {
    case 'getJobBoard':
      return getBoard()
    case 'listFinishedJobs':
      return listFinished(command)
    case 'searchJobs':
      return searchJobs(command)
  }
}

// Publishing

type Input = ReadonlyArray<unknown>

const isSameInput = (a: Input, b: Input) => a.length === b.length && a.every((part, index) => part === b[index])

type Published = { input: Input; json: string }

let cards = new Map<string, Published>()
let state: Published | null = null
let boardInput: Input = []
let jobsCheckedAt = 0
let isJobCheckLate = false

const MINUTE_MS = 60_000

// Labels name days, and some of the board's say how long something lasts.
const cardTimes = (now: number) => new Date(now).toDateString()

const sharedInput = (now: number): Input => {
  const { recipes, checks, landModes } = store()
  const { instances, catalogs } = useProviders.getState()
  return [recipes, checks, landModes, instances, catalogs, useSettings.getState(), i18n.locale, cardTimes(now)]
}

const stateInput = (now: number): Input => {
  const { jobs, views, nights, merges, isPaused, limits, factory, awayFrom, reviews, checks, landModes } = store()
  const { projects } = useWorkspace.getState()
  const minute = Math.floor(now / MINUTE_MS)
  return [
    jobs,
    views,
    nights,
    merges,
    isPaused,
    limits,
    factory,
    awayFrom,
    reviews,
    checks,
    landModes,
    projects,
    i18n.locale,
    minute
  ]
}

const changedCards = (now: number): Array<JobCard> => {
  const { liveFacts, overlaps } = store()
  const { threads, projects } = useWorkspace.getState()
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  const shared = sharedInput(now)
  const next = new Map<string, Published>()
  const changed: Array<JobCard> = []
  for (const placed of placedJobs()) {
    const { job, view } = placed
    const thread = job.threadId === null ? undefined : byId.get(job.threadId)
    const input = [
      job,
      view,
      liveFacts.get(job.id),
      overlaps.get(job.id),
      thread === undefined,
      thread?.agent,
      thread?.choice,
      projects,
      ...shared
    ]
    const known = cards.get(job.id)
    if (known && isSameInput(known.input, input)) {
      next.set(job.id, known)
      continue
    }
    const card = cardOf(placed, thread, now)
    const json = JSON.stringify(card)
    next.set(job.id, { input, json })
    if (json !== known?.json) changed.push(card)
  }
  cards = next
  return changed
}

const changedState = (now: number): JobBoardState | null => {
  const input = stateInput(now)
  if (state && isSameInput(state.input, input)) return null
  const next = boardState(now)
  const json = JSON.stringify(next)
  const isNews = json !== state?.json
  state = { input, json }
  return isNews ? next : null
}

// Everything the cards are made of. Streaming in a thread changes `threads` alone, and then only the cards of jobs whose
// thread got another agent or model are made again.
const boardInputNow = (now: number): Input => {
  const { liveFacts, overlaps } = store()
  return [useWorkspace.getState().threads, liveFacts, overlaps, ...stateInput(now), ...sharedInput(now)]
}

const boardEvents = (now: number): Array<Event> => {
  const input = boardInputNow(now)
  if (isSameInput(input, boardInput)) return []
  boardInput = input
  const before = [...cards.keys()]
  const changed = changedCards(now)
  // A job without a view yet is on its way in, not gone.
  const known = new Set(store().jobs.map((job) => job.id))
  const removed = before.filter((jobId) => !known.has(jobId))
  const next = changedState(now)
  if (changed.length + removed.length === 0 && next === null) return []
  const events: Array<Event> = [
    { type: 'jobsChanged', cards: changed.slice(0, JOB_CARDS_PER_EVENT), removed, state: next }
  ]
  for (let at = JOB_CARDS_PER_EVENT; at < changed.length; at += JOB_CARDS_PER_EVENT) {
    events.push({ type: 'jobsChanged', cards: changed.slice(at, at + JOB_CARDS_PER_EVENT), removed: [], state: null })
  }
  return events
}

const jobChecks = (now: number): Array<Event> => {
  isJobCheckLate = shownJobs.size > 0 && now - jobsCheckedAt < JOB_CHECK_MS
  if (shownJobs.size === 0 || isJobCheckLate) return []
  jobsCheckedAt = now
  const byId = new Map(placedJobs().map((placed) => [placed.job.id, placed]))
  return [...shownJobs].flatMap(([jobId, shown]): Array<Event> => {
    const placed = byId.get(jobId)
    if (placed) {
      const current = versionOf(detailOf(placed.job, placed.view))
      if ([...shown].every((version) => version === current)) return []
    }
    shownJobs.delete(jobId)
    return [{ type: 'jobChanged', jobId }]
  })
}

export const jobEvents = (now: number) => [...boardEvents(now), ...jobChecks(now)]

// The stores may not change again after a check that was put off, so the publisher has to come back for it.
export const owesJobCheck = () => isJobCheckLate

export const startJobEvents = () => {
  const now = Date.now()
  boardInput = boardInputNow(now)
  changedCards(now)
  changedState(now)
}

export const stopJobEvents = () => {
  cards = new Map()
  state = null
  boardInput = []
  shownJobs.clear()
  jobsCheckedAt = 0
  isJobCheckLate = false
}

export const onJobStores = (markDirty: () => void) => [useJobs.subscribe(markDirty)]
