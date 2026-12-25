import { plural, t } from '@lingui/core/macro'
import { toast } from 'sonner'
import type { ExternalToast } from 'sonner'
import { worksFor } from '@/features/bots/caps'
import type { ComposerSubmission } from '@/features/composer/types'
import { replaceAttachmentTokens } from '@/features/composer/utils'
import { showPage } from '@/features/shell/utils'
import { projectThreadChoice } from '@/features/threads/utils'
import { isHiddenThread } from '@/features/workspace/order'
import { newId, useWorkspace } from '@/features/workspace/store'
import type { Project, ProjectId, Thread } from '@/features/workspace/types'
import { localProjects, paletteProjects, settleThread } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'
import type { IssueDetail, LinearIssue } from '@/lib/ipc'
import { boardColumns } from './board'
import type { DropTarget } from './board'
import { dropBreakdown } from './breakdown'
import { useCarry } from './carry'
import { DEFAULT_JOB_LIMITS, DEFAULT_RECIPE, MAX_JOBS, MAX_TITLE_CHARS } from './constants'
import { useJobDialogs } from './dialogs'
import type { JobAsk } from './dialogs'
import { blockersOf, openWave, startWarnings, stuckWhy, wouldLoop } from './engine'
import { NO_TRIES } from './gate'
import { pinStart } from './gatekeeper'
import { isLinearOnBoard, issuesOnBoard } from './issues'
import { canFlipKind, flippedKind, withKind } from './kinds'
import { holdsBackNoMore, whenLabel } from './labels'
import { isLanding, landRulesOf } from './landing'
import { planMove, reorder } from './moves'
import type { Move } from './moves'
import { errorText, findJob } from './now'
import { openJobOnBoard } from './open'
import {
  accessOf,
  boardNow,
  goOnJob,
  pauseJob,
  readsOnly,
  refreshNow,
  sharedProjects,
  startJob,
  takeAsIs,
  takeOffQueue
} from './runner'
import { canRunOnAuto, mayStopToAsk } from './several'
import type { HowSeveral, PlannedStart, SeveralWorld } from './several'
import { jobOfThread, movedParts, useJobs, withEvent } from './store'
import type {
  HandIn,
  Job,
  JobColumn,
  JobDraft,
  JobEditor,
  JobPhase,
  JobSource,
  JobView,
  LandMode,
  QueuePlan
} from './types'

const store = () => useJobs.getState()

const change = (jobId: string, patch: (job: Job) => Job) => store().change(jobId, patch)

const MOVE_TOAST = 'job-move'
// Pressing Undo takes its toast away, and with it whatever has the same id by then.
const UNDONE_TOAST = 'job-undone'

type UndoOptions = { description?: string; undo: () => void }

const tellWithUndo = (message: string, { description, undo }: UndoOptions) =>
  toast(message, {
    id: MOVE_TOAST,
    description,
    action: { label: t`Undo`, onClick: undo }
  })

// What a move did, for whoever asked for it to tell. `undo` answers whether it still could.
export type Moved = { jobId: string; message: string; description?: string; undo: (() => boolean) | null }

const tellMoved = ({ jobId, message, description, undo }: Moved) => {
  if (undo === null) {
    toast(message, { id: MOVE_TOAST, description })
    return
  }
  tellWithUndo(message, {
    description,
    undo: () => {
      if (undo()) wantCard(jobId)
      else toast(movedOn(), { id: UNDONE_TOAST })
    }
  })
}

export const movedOn = () => t`The job has moved on since, so it stays where it is.`

const wantCard = (jobId: string) => useCarry.getState().want({ ids: [jobId], column: 'pending' })

// The cards next to a job in its column, the one below it first, as they are on the board now.
const neighboursOf = (jobId: string) => {
  const { jobs, views, projectFilter, search } = store()
  for (const { column, groups } of boardColumns(jobs, views, { projectId: projectFilter, search })) {
    const ids = groups.flatMap((group) => group.jobs.map(({ job }) => job.id))
    const at = ids.indexOf(jobId)
    if (at !== -1) return { ids: [...ids.slice(at + 1, at + 2), ...ids.slice(Math.max(0, at - 1), at)], column }
  }
  return null
}

const openJobs = () => store().jobs.filter((job) => store().views.get(job.id)?.group !== 'finished')

// Puts a job back as it was, as long as nothing else has happened to it since. Called right after the move.
const undoTo = (before: Job, after: JobPhase, alsoUndo?: () => void) => {
  const { id } = before
  // A phone's undo is kept for a while, so it does not hold on to the whole job with its images.
  const parts = movedParts(before)
  const { landing, landed } = findJob(id) ?? before
  return () => {
    const now = findJob(id)
    if (now?.phase !== after || now.landing !== landing || now.landed !== landed || isLanding(now)) return false
    // Other jobs may have been told to wait for this one since.
    if (parts.phase.kind === 'queued' && wouldLoop(openJobs(), { ...now, ...parts })) return false
    // Only what the move changed goes back; the job may have been edited since.
    change(id, (job) => ({ ...job, ...parts }))
    alsoUndo?.()
    refreshNow()
    return true
  }
}

const phaseOf = (jobId: string) => findJob(jobId)?.phase ?? { kind: 'pending' as const, at: 0 }

// Making jobs

export const emptyDraft = (projectId: ProjectId | null = defaultProjectId()): JobDraft => ({
  title: '',
  description: '',
  images: [],
  files: [],
  quote: null,
  doneWhen: [],
  projectId,
  recipe: DEFAULT_RECIPE,
  kind: 'code',
  kindBy: 'guess',
  wantsReview: remembersReview(projectId),
  choice: null,
  limits: DEFAULT_JOB_LIMITS,
  source: null,
  request: null,
  textBy: null,
  touches: []
})

export const remembersReview = (projectId: ProjectId | null) =>
  projectId === null || (store().reviews[projectId] ?? true)

export const jobProjects = (projects: Array<Project>) => paletteProjects(localProjects(projects))

export const defaultProjectId = (): ProjectId | null => {
  const { projectFilter, lastProjectId } = store()
  const usable = jobProjects(useWorkspace.getState().projects)
  const wanted = [projectFilter, lastProjectId].find((id) => usable.some((project) => project.id === id))
  return wanted ?? usable[0]?.id ?? null
}

const cutTitle = (title: string) => {
  const line = title.replace(/\s+/g, ' ').trim()
  return line.length <= MAX_TITLE_CHARS ? line : `${line.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…`
}

export const pointsOf = (texts: ReadonlyArray<string>) => texts.map((text) => ({ id: newId(), text }))

const jobOf = (draft: JobDraft, order: number, now: number): Job => ({
  ...withKind(draft),
  id: newId(),
  title: cutTitle(draft.title),
  wave: null,
  after: [],
  startAt: null,
  without: [],
  isDue: false,
  granted: null,
  waits: [],
  readSpent: null,
  order,
  phase: { kind: 'pending', at: now },
  startError: null,
  threadId: null,
  work: null,
  isReadOnly: false,
  move: null,
  report: null,
  baseCommit: null,
  handIn: null,
  lastHandIn: null,
  handInAskedAt: null,
  change: null,
  check: null,
  review: null,
  tries: NO_TRIES,
  hadObjection: false,
  landing: null,
  landed: null,
  risk: null,
  isHeldBack: false,
  bringsOthers: false,
  mayPush: false,
  nextBase: null,
  plan: null,
  note: null,
  checkYes: null,
  interruptions: 0,
  facts: null,
  timeline: [{ at: now, kind: 'created', text: null }],
  createdAt: now,
  startedAt: null,
  endedAt: null
})

const orders = () => store().jobs.map((job) => job.order)

const lastOrder = () => Math.max(-1, ...orders()) + 1

// Puts jobs an agent wrote under what the user has, so nobody finds their own list pushed down.
export const addToldJobs = (drafts: ReadonlyArray<JobDraft>): Array<Job> => {
  if (store().jobs.length + drafts.length > MAX_JOBS) return []
  const now = Date.now()
  const first = lastOrder()
  const jobs = drafts.map((draft, index) => jobOf(draft, first + index, now))
  store().add(jobs)
  refreshNow()
  return jobs
}

export const boardIsFull = () => t`The board holds ${MAX_JOBS} jobs. Delete finished ones to add more.`

export const addJobs = (drafts: ReadonlyArray<JobDraft>): Array<Job> => {
  const jobs = putJobs(drafts)
  if (jobs === null) toast.error(boardIsFull())
  return jobs ?? []
}

// New jobs come in on top of Pending, right under the line they were typed in, in the order they were given. Null when
// the board has no room for all of them.
export const putJobs = (drafts: ReadonlyArray<JobDraft>): Array<Job> | null => {
  if (store().jobs.length + drafts.length > MAX_JOBS) return null
  const now = Date.now()
  const first = Math.min(0, ...orders()) - drafts.length
  const jobs = drafts.map((draft, index) => jobOf(draft, first + index, now))
  store().add(jobs)
  const projectId = drafts.at(-1)?.projectId
  if (projectId) useJobs.setState({ lastProjectId: projectId })
  refreshNow()
  return jobs
}

// Whoever asked for the job, or wrote its text, stands behind what came out of it too.
export const followUpDrafts = (job: Job, titles: ReadonlyArray<string>): Array<JobDraft> => {
  const { title: jobTitle, request, textBy } = job
  const quote = { label: t`Follow-up of “${jobTitle}”`, url: null, text: '' }
  return titles.map((title) => ({ ...emptyDraft(job.projectId ?? undefined), title, quote, request, textBy }))
}

const withAdded = (handIn: HandIn, titles: ReadonlyArray<string>): HandIn => ({
  ...handIn,
  added: [...new Set([...(handIn.added ?? []), ...titles])]
})

// Null when the board has no room for all of them.
export const putFollowUps = (job: Job, titles: ReadonlyArray<string>) => {
  const made = putJobs(followUpDrafts(job, titles))
  if (made === null) return null
  store().change(job.id, (current) => {
    const { handIn, lastHandIn } = current
    if (handIn) return { ...current, handIn: withAdded(handIn, titles) }
    return lastHandIn ? { ...current, lastHandIn: withAdded(lastHandIn, titles) } : current
  })
  return made
}

export const addFollowUps = (job: Job, titles: ReadonlyArray<string>) => {
  const added = putFollowUps(job, titles)
  if (added === null) {
    toast.error(boardIsFull())
    return
  }
  if (added.length === 1) tellAdded(added[0])
  else if (added.length > 1) toast(plural(added.length, { other: 'Added # jobs to Pending' }))
}

const tellAdded = (job: Job | undefined, options?: ExternalToast) => {
  if (job)
    toast(t`Added to Pending`, {
      ...options,
      description: job.title,
      action: { label: t`Open`, onClick: () => openJobOnBoard(job.id) }
    })
}

export const draftOfJob = (job: Job): JobDraft => ({
  title: job.title,
  description: job.description,
  images: job.images,
  files: job.files,
  quote: job.quote,
  doneWhen: job.doneWhen,
  projectId: job.projectId,
  recipe: job.recipe,
  kind: job.kind,
  kindBy: job.kindBy,
  wantsReview: job.wantsReview,
  choice: job.choice,
  limits: job.limits,
  source: job.source,
  request: job.request,
  textBy: job.textBy,
  touches: job.touches
})

export const openNewJob = (patch: Partial<JobDraft> = {}) => {
  const draft = { ...emptyDraft(), ...patch }
  store().openEditor({ jobId: null, draft, saved: draft })
}

export const openJobEditor = (jobId: string) => {
  const job = findJob(jobId)
  if (!job) return
  const draft = draftOfJob(job)
  store().openEditor({ jobId, draft, saved: draft })
}

// Saves what the job says. When it starts is changed on the board, so an edit never moves it.
export const saveJobEditor = (): Job | null => {
  const { editor, openEditor } = store()
  if (!editor || editor.draft.title.trim() === '') return null
  const { jobId, draft } = editor
  if (jobId === null) {
    const [job] = addJobs([cleanDraft(draft)])
    if (job) openEditor(null)
    if (job) rememberReview(editor)
    return job ?? null
  }
  if (!findJob(jobId)) return null
  if (!saveJob(jobId, draft)) {
    toast.error(t`In that project it would wait for itself, so nothing was saved.`, {
      description: t`A job there waits for this one and is in an earlier wave. Change what it waits for first.`
    })
    return null
  }
  rememberReview(editor)
  openEditor(null)
  return findJob(jobId) ?? null
}

const cleanDraft = (draft: JobDraft): JobDraft => ({
  ...draft,
  title: cutTitle(draft.title),
  doneWhen: draft.doneWhen.filter((check) => check.text.trim() !== '')
})

// False when it would wait for itself in the project it goes to. Nothing is saved then.
export const saveJob = (jobId: string, wanted: JobDraft): boolean => {
  const before = findJob(jobId)
  if (!before) return false
  const draft = cleanDraft(wanted)
  const isMoved = before.projectId !== draft.projectId
  // Waves count inside a project, so the number means nothing in another one.
  const wave = isMoved && before.wave !== null ? openWave(draft.projectId, store().jobs, store().views) : before.wave
  if (isMoved && wouldLoop(store().jobs, { ...before, projectId: draft.projectId, wave })) return false
  change(jobId, (current) => ({
    ...current,
    // Once it began, its agent and its files know the kind better than the text does.
    ...(current.startedAt === null ? withKind(draft) : { ...draft, kind: current.kind, kindBy: current.kindBy }),
    // It may have changed while the editor was open, and nobody edits it there.
    request: current.request,
    textBy: current.textBy,
    wave,
    startError: isMoved ? null : current.startError
  }))
  refreshNow()
  return true
}

// Only a switch the user moved is a choice worth keeping.
const rememberReview = ({ jobId, draft, saved }: JobEditor) =>
  keepReview(draft, jobId === null ? remembersReview(draft.projectId) : saved.wantsReview)

export const keepReview = (
  { projectId, wantsReview }: Pick<JobDraft, 'projectId' | 'wantsReview'>,
  before: boolean
) => {
  if (projectId !== null && wantsReview !== before) store().setReview(projectId, wantsReview)
}

export const flipKind = (jobId: string) => {
  change(jobId, (job) => (canFlipKind(job) ? { ...job, kind: flippedKind(job.kind), kindBy: 'user' } : job))
  refreshNow()
}

export const isEditorDirty = () => {
  const { editor } = store()
  return editor !== null && JSON.stringify(editor.draft) !== JSON.stringify(editor.saved)
}

export const canBecomeJob = (thread: Thread) =>
  thread.projectId !== null &&
  thread.environmentId === undefined &&
  thread.parent === undefined &&
  thread.bot === undefined &&
  !isHiddenThread(thread)

export const useThreadJobState = (thread: Thread | undefined) => {
  const isJob = useJobs((state) => state.jobs.some((job) => job.threadId === thread?.id))
  if (isJob) return 'is'
  return thread && canBecomeJob(thread) ? 'can' : 'none'
}

const phaseForThread = (thread: Thread, now: number): JobPhase => {
  if (thread.turnStartedAt !== null) return { kind: 'running', at: thread.turnStartedAt }
  if (!thread.items.some((item) => item.kind === 'user')) return { kind: 'pending', at: now }
  return thread.lastTurnStatus === 'done' ? { kind: 'handedIn', at: now } : { kind: 'paused', at: now, why: 'user' }
}

export const makeJobOfThread = (threadId: string) => {
  const known = jobOfThread(threadId)
  if (known) return openJobOnBoard(known.id)
  const job = adoptThread(threadId)
  if (!job) return
  toast(t`This thread is a job now`, {
    description: job.title,
    action: { label: t`Open`, onClick: () => openJobOnBoard(job.id) }
  })
}

// The thread itself becomes the job's: a second agent on the same work would only get in its way.
export const adoptThread = (threadId: string): Job | null => {
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === threadId)
  if (!thread || !canBecomeJob(thread)) return null
  const now = Date.now()
  const { worktree } = thread
  const phase = phaseForThread(thread, now)
  const hasRun = phase.kind !== 'pending'
  const job: Job = {
    ...jobOf(
      {
        ...emptyDraft(thread.projectId),
        title: thread.title,
        choice: thread.choice ?? null,
        request: worksFor(thread).request ?? null
      },
      lastOrder(),
      now
    ),
    // Its agent can write already, whatever the title asks.
    kind: 'code',
    phase,
    threadId,
    work: worktree ? { base: worktree.base, branch: worktree.branch, path: worktree.path } : null,
    startedAt: hasRun ? thread.createdAt : null,
    endedAt: hasRun ? thread.lastTurnEndedAt : null
  }
  store().add([job])
  // Its agent goes on, so the start is noted now and not when it hands in.
  pinStart(job.id).catch((error: unknown) => console.error('Could not read where a job starts', error))
  refreshNow()
  return job
}

type FoundIssue = {
  source: Extract<JobSource, { kind: 'issue' | 'task' }>
  label: string
  title: string
  text: string
  author: string | null
  isOwn: boolean
}

export const ofGithub = ({ number, url, title, body, author, isOwn }: IssueDetail): FoundIssue => ({
  source: { kind: 'issue', number, url },
  label: `GitHub issue #${number}`,
  title,
  text: body,
  author,
  isOwn
})

export const ofLinear = ({ id, key, url, title, body, author, isOwn }: LinearIssue): FoundIssue => ({
  source: { kind: 'task', tracker: 'linear', id, key, url },
  label: `Linear issue ${key}`,
  title,
  text: body,
  author,
  isOwn
})

const draftOfIssue = ({ source, label, title, text, author, isOwn }: FoundIssue, projectId: ProjectId): JobDraft => ({
  ...emptyDraft(projectId),
  title,
  quote: { label, url: source.url, text },
  source,
  textBy: isOwn ? null : (author ?? t`someone else`)
})

const isOnBoard = ({ source }: FoundIssue) => {
  const onBoard = issuesOnBoard(store().jobs)
  return source.kind === 'task' ? isLinearOnBoard(onBoard, source) : onBoard.has(source.url)
}

// The issues dialog can stay open, and a toast in the corner covers its button to add jobs.
const OVER_ISSUES: ExternalToast = { position: 'top-center' }

// The jobs made of the issues that are not on the board yet. Null when it has no room for them.
export const putIssues = (issues: ReadonlyArray<FoundIssue>, projectId: ProjectId): Array<Job> | null =>
  putJobs(issues.filter((issue) => !isOnBoard(issue)).map((issue) => draftOfIssue(issue, projectId)))

const addIssues = (issues: ReadonlyArray<FoundIssue>, projectId: ProjectId): boolean => {
  const added = putIssues(issues, projectId)
  if (added === null) {
    toast.error(boardIsFull())
    return false
  }
  if (added.length === 0) {
    if (issues.length > 0) toast(t`Already on the board`, OVER_ISSUES)
    return true
  }
  if (added.length === 1) tellAdded(added[0], OVER_ISSUES)
  else if (added.length > 1)
    toast(plural(added.length, { other: 'Added # jobs to Pending' }), {
      ...OVER_ISSUES,
      action: { label: t`Open`, onClick: () => showPage('jobs') }
    })
  return true
}

const tellUnread = (description?: string) =>
  toast.error(t`Some issues could not be read`, { ...OVER_ISSUES, description })

export const makeJobOfIssue = (issue: IssueDetail, projectId: ProjectId) => addIssues([ofGithub(issue)], projectId)

export const makeJobOfLinear = (issue: LinearIssue, projectId: ProjectId) => addIssues([ofLinear(issue)], projectId)

const ISSUES_AT_ONCE = 6

// The list has no texts, so each issue is read first. It stops at the first ones that cannot be read.
export const readIssues = async (root: string, numbers: ReadonlyArray<number>) => {
  const issues: Array<IssueDetail> = []
  let problem: string | null = null
  for (let index = 0; index < numbers.length && problem === null; index += ISSUES_AT_ONCE) {
    const read = await Promise.allSettled(
      numbers.slice(index, index + ISSUES_AT_ONCE).map((number) => ipc.issuesView(root, number))
    )
    for (const result of read) {
      if (result.status === 'fulfilled') issues.push(result.value)
      else problem = errorText(result.reason)
    }
  }
  return { issues, problem }
}

// Resolves to the ones that could not be read or added.
export const makeJobsOfIssues = async (root: string, numbers: ReadonlyArray<number>, projectId: ProjectId) => {
  const { issues, problem } = await readIssues(root, numbers)
  const areAdded = addIssues(issues.map(ofGithub), projectId)
  if (problem !== null) tellUnread(problem)
  const done = new Set(areAdded ? issues.map(({ number }) => number) : [])
  return numbers.filter((number) => !done.has(number))
}

// By id, as the picker has them. Without a project nothing is added.
export const addGithubIssues = async (root: string, ids: ReadonlyArray<string>, projectId: ProjectId | null) =>
  projectId === null ? ids : (await makeJobsOfIssues(root, ids.map(Number), projectId)).map(String)

export const makeJobsOfLinear = async (ids: ReadonlyArray<string>, projectId: ProjectId) => {
  let issues: Array<LinearIssue>
  try {
    issues = await ipc.linearIssuesRead([...ids])
  } catch (error) {
    tellUnread(errorText(error))
    return [...ids]
  }
  const areAdded = addIssues(issues.map(ofLinear), projectId)
  if (issues.length < ids.length) tellUnread()
  const done = new Set(areAdded ? issues.map(({ id }) => id) : [])
  return ids.filter((id) => !done.has(id))
}

export const projectOfThread = (threadId: string | undefined) =>
  useWorkspace.getState().threads.find((thread) => thread.id === threadId)?.projectId ?? null

const JOB_COMMAND = /^\/job(?:\s+([\s\S]*))?$/

// `/job Fix the login` in a composer makes a job there and then; alone it opens the full editor.
export const isJobCommand = (text: string) => JOB_COMMAND.test(text.trim())

export const takeJobCommand = ({ text, images, attachments }: ComposerSubmission, projectId: ProjectId | null) => {
  const found = JOB_COMMAND.exec(text.trim())
  if (!found) return false
  const plain = replaceAttachmentTokens(found[1]?.trim() ?? '', attachments, (file) => file.name)
  const [title = '', ...rest] = plain.split('\n')
  const draft: JobDraft = {
    ...emptyDraft(projectId ?? undefined),
    title,
    description: rest.join('\n').trim() || (title.length > MAX_TITLE_CHARS ? title : ''),
    images: images.map(({ name, mediaType, dataBase64 }) => ({
      name,
      mediaType,
      dataBase64
    })),
    files: attachments
  }
  if (title === '') {
    openNewJob(draft)
    showPage('jobs')
  } else tellAdded(addJobs([draft])[0])
  return true
}

export const copyDraft = (job: Job): JobDraft => ({
  ...draftOfJob(job),
  source: { kind: 'job', jobId: job.id, title: job.title }
})

export const copyJob = (jobId: string): Job | null => {
  const job = findJob(jobId)
  return job ? (addJobs([copyDraft(job)])[0] ?? null) : null
}

// The file is gone, so unlike without a report there is no undo.
export const deleteJobAndReport = (jobId: string) => {
  if (!findJob(jobId) || store().views.get(jobId)?.isOpen) return
  const beside = neighboursOf(jobId)
  store().remove(new Set([jobId]))
  refreshNow()
  useCarry.getState().want(beside)
  ipc.jobReportRemove(jobId).catch((error: unknown) => {
    toast.error(t`The job is gone, but its report could not be deleted`, { description: errorText(error) })
  })
}

export const deleteJob = (jobId: string) => {
  const job = findJob(jobId)
  if (!job || store().views.get(jobId)?.isOpen) return
  if (job.report) return useJobDialogs.getState().setAsk({ kind: 'delete', jobId })
  const beside = neighboursOf(jobId)
  const { message, description, undo } = removeJob(job)
  useCarry.getState().want(beside)
  tellWithUndo(message, {
    description,
    undo: () => {
      if (undo()) return wantCard(jobId)
      const taken = job.threadId === null ? null : jobOfThread(job.threadId)
      if (taken) openJobOnBoard(taken.id)
    }
  })
}

// Jobs that wait for a job that is gone wait for it no longer.
export const waitingFor = (jobId: string) => store().jobs.filter((other) => other.after.includes(jobId))

// Takes a job without a report off the board. The undo cannot bring it back once its thread is another job's.
export const removeJob = (job: Job): Moved & { undo: () => boolean } => {
  const jobId = job.id
  const linked = waitingFor(jobId).map((other) => other.id)
  store().remove(new Set([jobId]))
  refreshNow()
  return {
    jobId,
    message: t`Job deleted`,
    description: job.threadId === null ? job.title : t`Its thread and its files stay where they are.`,
    undo: () => {
      if (findJob(jobId) || (job.threadId !== null && jobOfThread(job.threadId))) return false
      if (job.phase.kind === 'queued' && wouldLoop(openJobs(), job)) return false
      store().add([job])
      for (const id of linked) {
        const other = findJob(id)
        const after = [...(other?.after ?? []), jobId]
        if (other && !wouldLoop(store().jobs, { ...other, after })) change(id, (current) => ({ ...current, after }))
      }
      refreshNow()
      return true
    }
  }
}

// Turns the ticked part of a plan into jobs. Its first wave joins the one that is open in the project.
export const addPlannedJobs = ({ isQueued }: { isQueued: boolean }): number => {
  const { breakdown, jobs: known, views } = store()
  const planned = (breakdown?.jobs ?? [])
    .filter((job) => job.isTicked && job.title.trim() !== '')
    .toSorted((a, b) => a.wave - b.wave)
  if (!breakdown || planned.length === 0) return 0
  const { projectId } = breakdown
  const first = openWave(projectId, known, views)
  const waves = [...new Set(planned.map((job) => job.wave))].toSorted((a, b) => a - b)
  const added = addJobs(
    planned.map((job) => ({
      ...emptyDraft(projectId),
      title: job.title,
      description: job.description.trim(),
      doneWhen: pointsOf(job.doneWhen.filter((text) => text.trim() !== '')),
      touches: job.files.map((file) => file.trim()).filter((file) => file !== '')
    }))
  )
  if (added.length === 0) return 0
  if (isQueued)
    added.forEach((job, index) => {
      const wave = first + Math.max(0, waves.indexOf(planned[index]?.wave ?? 1))
      queueJob(job.id, { wave, after: [], startAt: null })
    })
  dropBreakdown()
  return added.length
}

// The queue

export const waitsForItself = () => t`That would make the job wait for itself, so nothing changed.`

const loopRefused = () => toast.error(waitsForItself(), { id: MOVE_TOAST })

const queueJob = (jobId: string, plan: QueuePlan, phase?: JobPhase): boolean => {
  if (!findJob(jobId)) return false
  const isQueued = putInQueue(jobId, plan, { phase })
  if (!isQueued) loopRefused()
  return isQueued
}

// False when the job would wait for itself. Nothing changes then.
const putInQueue = (
  jobId: string,
  plan: QueuePlan,
  { runsOnAuto = false, phase }: { runsOnAuto?: boolean; phase?: JobPhase } = {}
): boolean => {
  const { jobs } = store()
  const job = findJob(jobId)
  if (!job || wouldLoop(jobs, { ...job, ...plan })) return false
  const now = Date.now()
  const isQueued = job.phase.kind === 'queued'
  change(jobId, (current) => {
    const next: Job = {
      ...current,
      ...plan,
      ...(runsOnAuto && onAuto(current, now)),
      phase: phase ?? { kind: 'queued', at: now },
      isDue: false,
      without: [],
      startError: null,
      order: isQueued && plan.wave === current.wave ? current.order : lastOrder()
    }
    return isQueued ? next : withEvent(next, 'queued', now)
  })
  refreshNow()
  return true
}

export const severalWorld = ({
  jobs,
  views,
  isPaused,
  limits
}: Pick<ReturnType<typeof store>, 'jobs' | 'views' | 'isPaused' | 'limits'>): SeveralWorld => ({
  jobs,
  views,
  isPaused,
  limits,
  sharedProjects: sharedProjects(),
  rulesOf: landRulesOf,
  accessOf,
  readsOnly,
  openWaveOf: (projectId) => openWave(projectId, jobs, views)
})

type SeveralStart = Pick<HowSeveral, 'passes' | 'runsOnAuto' | 'collects' | 'unpauses'> & {
  planned: ReadonlyArray<PlannedStart>
}

const onAuto = (job: Job, now: number): Pick<Job, 'choice'> | null => {
  if (!canRunOnAuto(job)) return null
  const project = useWorkspace.getState().projects.find((candidate) => candidate.id === job.projectId) ?? null
  return { choice: { ...(job.choice ?? projectThreadChoice(project, now)), access: 'auto' } }
}

// Queues them all or none. The undo takes back every one that has not started since.
export const queueSeveral = ({ planned, passes, runsOnAuto, collects, unpauses }: SeveralStart): boolean => {
  const now = Date.now()
  const first = lastOrder()
  const known = store().jobs
  const changed = new Map<string, Job>()
  planned.forEach(({ job, plan }, index) => {
    const next: Job = {
      ...job,
      ...plan,
      ...(runsOnAuto && onAuto(job, now)),
      phase: { kind: 'queued', at: now },
      isDue: false,
      without: [...passes],
      startError: null,
      order: first + index
    }
    changed.set(job.id, withEvent(next, 'queued', now))
  })
  const all = known.map((job) => changed.get(job.id) ?? job)
  const looping = planned.find(({ job }) => wouldLoop(all, changed.get(job.id) ?? job))
  if (planned.length === 0) return false
  if (looping) {
    const { title } = looping.job
    toast.error(t`“${title}” would wait for itself, so nothing was queued.`, {
      id: MOVE_TOAST,
      description: t`Another job waits for it and is in an earlier wave.`
    })
    return false
  }
  const { landModes, isPaused, setLandMode, setPaused } = store()
  const projectIds = new Set(planned.flatMap(({ job }) => job.projectId ?? []))
  const modes = [...collects].flatMap((id): Array<[ProjectId, LandMode]> =>
    projectIds.has(id) ? [[id, landModes[id] ?? 'ask']] : []
  )
  useJobs.setState({ jobs: all })
  for (const [id] of modes) setLandMode(id, 'collect')
  if (unpauses) setPaused(false)
  const startAt = planned[0]?.plan.startAt ?? null
  const when = startAt === null ? '' : whenLabel(startAt, now)
  refreshNow()
  tellWithUndo(plural(planned.length, { one: 'Queued # job', other: 'Queued # jobs' }), {
    description: when === '' ? undefined : t`Planned: ${when}`,
    undo: () =>
      undoSeveral([...changed.values()], new Map(planned.map(({ job }) => [job.id, job])), {
        modes,
        pauses: unpauses && isPaused
      })
  })
  return true
}

type AlsoUndo = { modes: ReadonlyArray<[ProjectId, LandMode]>; pauses: boolean }

const undoSeveral = (after: ReadonlyArray<Job>, before: ReadonlyMap<string, Job>, { modes, pauses }: AlsoUndo) => {
  const hasStarted = ({ id, phase }: Job) => findJob(id)?.phase !== phase
  // Before the jobs go back, and only what the start itself had changed.
  if (pauses && !after.some(hasStarted)) store().setPaused(true)
  for (const [id, mode] of modes) {
    const isFree = !after.some((job) => job.projectId === id && hasStarted(job))
    if (isFree && store().landModes[id] === 'collect') store().setLandMode(id, mode)
  }
  let count = 0
  for (const { id, phase } of after) {
    const known = before.get(id)
    if (!known || findJob(id)?.phase !== phase) continue
    count += 1
    change(id, (job) => ({ ...job, ...movedParts(known), choice: known.choice }))
  }
  refreshNow()
  const [first] = after
  if (first) wantCard(first.id)
  const gone = after.length - count
  const goesOn = plural(gone, { one: '# had started and goes on.', other: '# had started and go on.' })
  if (count === 0) {
    toast(t`Nothing could be taken back`, { id: UNDONE_TOAST, description: goesOn })
    return
  }
  toast(plural(count, { one: '# job is back in Pending', other: '# jobs are back in Pending' }), {
    id: UNDONE_TOAST,
    description: gone === 0 ? undefined : goesOn
  })
}

export const usualPlan = (job: Job): QueuePlan => {
  const { jobs, views } = store()
  return {
    wave: openWave(job.projectId, jobs, views),
    after: [],
    startAt: null
  }
}

// A job picked by hand joins the wave of the one it waits for, so the next wave waits for both.
const planAfter = (job: Job, afterId: string): QueuePlan => {
  const other = findJob(afterId)
  const wave = other?.projectId === job.projectId ? other?.wave : null
  return { wave: wave ?? usualPlan(job).wave, after: [afterId], startAt: null }
}

// After several jobs it joins the last of their waves.
export const planAfterAll = (job: Job, ids: ReadonlyArray<string>): QueuePlan => {
  const waves = ids.map((id) => planAfter(job, id).wave ?? 0)
  return { wave: Math.max(1, ...waves), after: [...ids], startAt: null }
}

// The waves of the job's project as it is asked when to start. `ahead` counts the jobs of earlier waves that hold one
// back, and the last wave is always a new one.
export const wavesFor = ({ id, projectId }: Pick<Job, 'id' | 'projectId'>, { jobs, views }: Placed) => {
  const counts = new Map<number, { jobs: number; blocking: number }>()
  for (const other of jobs) {
    const view = views.get(other.id)
    if (other.id === id || other.projectId !== projectId || other.wave === null) continue
    if (!view || view.column === 'pending' || view.group === 'finished') continue
    const known = counts.get(other.wave) ?? { jobs: 0, blocking: 0 }
    counts.set(other.wave, { jobs: known.jobs + 1, blocking: known.blocking + (other.landed === null ? 1 : 0) })
  }
  const sorted = [...counts].toSorted(([a], [b]) => a - b)
  const aheadOf = (wave: number) =>
    sorted.reduce((sum, [number, { blocking }]) => (number < wave ? sum + blocking : sum), 0)
  const newWave = Math.max(0, ...counts.keys()) + 1
  return [...sorted.map(([wave, { jobs: count }]) => ({ wave, jobs: count })), { wave: newWave, jobs: 0 }].map(
    (one) => ({ ...one, ahead: aheadOf(one.wave), isNew: one.wave === newWave })
  )
}

type Placed = Pick<ReturnType<typeof store>, 'jobs' | 'views'>

type QueueAsk = Pick<Extract<JobAsk, { kind: 'queue' }>, 'jobId' | 'before' | 'phase'>

// Every way out of the question but a choice: the job is where it came from, as if nobody had asked. Whatever a phone
// did with it meanwhile stays.
export const putBack = ({ jobId, before, phase }: QueueAsk) => {
  if (before.phase.kind === 'queued' || findJob(jobId)?.phase !== phase) return
  change(jobId, (current) => ({ ...current, ...movedParts(before) }))
  refreshNow()
}

export const askHow = (jobId: string, wave?: number) => {
  answerHow(null)
  const before = findJob(jobId)
  if (!before) return
  const plan = usualPlan(before)
  const phase = { kind: 'queued' as const, at: Date.now() }
  // Open before the job is in the queue, or it could start while the user still picks when.
  useJobDialogs.getState().setAsk({ kind: 'queue', jobId, before, phase })
  if (!queueJob(jobId, { ...plan, wave: wave ?? plan.wave }, phase)) useJobDialogs.getState().setAsk(null)
}

const planLabel = ({ wave, startAt }: QueuePlan, now: number) => {
  if (startAt === null) return t`Queued in wave ${wave ?? 1}`
  const when = whenLabel(startAt, now)
  return t`Planned: ${when}`
}

export const mayStop = (job: Job) => mayStopToAsk(accessOf(job))

// It starts when nobody may be there, and could wait for an approval all night.
export const stopsUnwatched = (job: Job, view: JobView) =>
  view.reason?.kind === 'planned' && !readsOnly(job) && mayStop(job)

export const offersAuto = (job: Job) => !readsOnly(job) && mayStop(job) && canRunOnAuto(job)

// Closes the question with what was picked. Null puts the job back where it came from.
export const answerHow = (plan: QueuePlan | null, { runsOnAuto = false } = {}) => {
  const { ask, setAsk } = useJobDialogs.getState()
  if (ask?.kind !== 'queue') return
  const { jobId, before } = ask
  const job = findJob(jobId)
  if (plan === null || !job) {
    putBack(ask)
    setAsk(null)
    refreshNow()
    return
  }
  if (job.phase !== ask.phase) {
    setAsk(null)
    toast(movedOn(), { id: MOVE_TOAST })
    refreshNow()
    return
  }
  const moved = queueAs(before, plan, { runsOnAuto })
  if (!moved) {
    loopRefused()
    return
  }
  setAsk(null)
  tellMoved(moved)
  refreshNow()
}

// For whoever queues the job elsewhere while the desktop still asks when it should start.
export const dropHowQuestion = (jobId: string) => {
  const { ask } = useJobDialogs.getState()
  if (ask?.kind === 'queue' && ask.jobId === jobId) answerHow(null)
}

// Null when it would wait for itself. `before` is what an undo goes back to.
export const queueAs = (before: Job, plan: QueuePlan, { runsOnAuto = false } = {}): Moved | null => {
  const { id: jobId, title, choice } = before
  if (!putInQueue(jobId, plan, { runsOnAuto })) return null
  const queued = phaseOf(jobId)
  // With room for it the job has started by now, and a job at work is stopped, not taken back.
  const canUndo = queued.kind === 'queued'
  return {
    jobId,
    message: planLabel(plan, Date.now()),
    description: title,
    undo: canUndo
      ? undoTo(before, queued, () => {
          if (runsOnAuto) change(jobId, (current) => ({ ...current, choice }))
        })
      : null
  }
}

export const changeWhen = (jobId: string) => {
  answerHow(null)
  const before = findJob(jobId)
  if (before) useJobDialogs.getState().setAsk({ kind: 'queue', jobId, before, phase: before.phase })
}

// Everything in the project that the same stuck jobs hold back goes on, not only the card that was clicked.
export const goOnWithout = (jobId: string) => {
  const { jobs, views } = store()
  const job = findJob(jobId)
  if (!job) return
  const stuck = new Set(
    blockersOf(job, jobs, views).flatMap(({ job: other, view }) => (stuckWhy(view) === null ? [] : [other.id]))
  )
  const released = jobs.flatMap((other) => {
    if (other.phase.kind !== 'queued' || other.projectId !== job.projectId) return []
    const ids = blockersOf(other, jobs, views).flatMap((blocker) => (stuck.has(blocker.job.id) ? [blocker.job.id] : []))
    return ids.length > 0 ? [{ id: other.id, before: other.without, ids }] : []
  })
  for (const { id, ids } of released) change(id, (other) => ({ ...other, without: [...other.without, ...ids] }))
  refreshNow()
}

// Moving

export const startByHand = (jobId: string) => {
  const { world, board } = boardNow()
  const job = findJob(jobId)
  if (!job || board.views.get(jobId)?.isOpen) return
  const warnings = startWarnings(job, world, board)
  if (warnings.length > 0) useJobDialogs.getState().setAsk({ kind: 'start', jobId, warnings })
  else void goOnJob(jobId)
}

const finishThread = (job: Job) => {
  const thread = useWorkspace.getState().threads.find((candidate) => candidate.id === job.threadId)
  if (!thread || thread.settledAt !== null) return () => undefined
  settleThread(thread.id, true)
  return () => settleThread(thread.id, false)
}

export const acceptJob = (jobId: string) => {
  const moved = acceptAs(jobId)
  if (moved) tellMoved(moved)
}

export const acceptAs = (jobId: string): Moved | null => {
  const job = findJob(jobId)
  if (!job || store().views.get(jobId)?.isOpen) return null
  const now = Date.now()
  change(jobId, (current) =>
    withEvent({ ...current, phase: { kind: 'finished', at: now, how: 'accepted' } }, 'finished', now)
  )
  const after = phaseOf(jobId)
  const unsettle = finishThread(job)
  refreshNow()
  return { jobId, message: t`Finished`, description: job.title, undo: undoTo(job, after, unsettle) }
}

// Work that is on a branch only is named first, or a finished job would hide it.
export const hidesWork = ({ work, change: last, landed }: Pick<Job, 'work' | 'change' | 'landed'>) =>
  work !== null && !last?.isOnBase && landed === null

export const finishJob = (jobId: string) => {
  const job = findJob(jobId)
  if (!job || store().views.get(jobId)?.isOpen) return
  if (!hidesWork(job)) acceptJob(jobId)
  else useJobDialogs.getState().setAsk({ kind: 'settle', jobId })
}

export const closeJob = (jobId: string, how: 'anotherWay' | 'notNeeded', options?: { canUndo: boolean }) => {
  const moved = closeAs(jobId, how, options)
  if (moved) tellMoved(moved)
}

export const closeAs = (jobId: string, how: 'anotherWay' | 'notNeeded', { canUndo = true } = {}): Moved | null => {
  const job = findJob(jobId)
  if (!job || store().views.get(jobId)?.isOpen) return null
  const now = Date.now()
  const label = how === 'anotherWay' ? t`Done another way` : t`Not needed`
  change(jobId, (current) =>
    withEvent(
      {
        ...current,
        phase: { kind: 'finished', at: now, how },
        startError: null
      },
      'closed',
      now,
      label
    )
  )
  const after = phaseOf(jobId)
  const unsettle = finishThread(job)
  refreshNow()
  return { jobId, message: label, description: job.title, undo: canUndo ? undoTo(job, after, unsettle) : null }
}

export const unqueueAs = (job: Job, keepsWork: boolean): Moved => {
  // Taking it off also ends the wait for a usage limit, which an undo could not bring back.
  const canUndo = store().views.get(job.id)?.reason?.kind !== 'limit'
  takeOffQueue(job.id)
  const after = phaseOf(job.id)
  return {
    jobId: job.id,
    message: t`Back in Pending`,
    description: keepsWork ? t`It keeps its thread and its work.` : job.title,
    undo: canUndo ? undoTo(job, after) : null
  }
}

export const takeAs = (job: Job): Moved => {
  takeAsIs(job.id)
  return {
    jobId: job.id,
    message: t`Taken as it is`,
    description: holdsBackNoMore(),
    undo: undoTo(job, phaseOf(job.id))
  }
}

const run = (job: Job, move: Move, wave?: number) => {
  const { setAsk } = useJobDialogs.getState()
  switch (move.kind) {
    case 'none':
      if (store().views.get(job.id)?.reason?.kind === 'stopping')
        toast(t`Its agent is still stopping. Try again in a moment.`, {
          id: MOVE_TOAST
        })
      return
    case 'answerFirst':
      toast(t`It waits for your answer first`, {
        id: MOVE_TOAST,
        description: job.title,
        action: { label: t`Open`, onClick: () => openJobOnBoard(job.id) }
      })
      return
    case 'queue':
      askHow(job.id, wave)
      return
    case 'start':
    case 'goOn':
      if (move.warnings.length > 0) setAsk({ kind: 'start', jobId: job.id, warnings: move.warnings })
      else void (move.kind === 'start' ? startJob(job.id) : goOnJob(job.id))
      return
    case 'unqueue':
      tellMoved(unqueueAs(job, move.keepsWork))
      return
    case 'pause':
      pauseJob(job.id)
      return
    case 'takeAsIs':
      tellMoved(takeAs(job))
      return
    case 'giveUp':
    case 'finish':
    case 'close':
    case 'reopen':
      setAsk({ kind: move.kind, jobId: job.id })
      return
    case 'copy': {
      const copy = copyJob(job.id)
      if (!copy) return
      if (move.to === 'waiting') askHow(copy.id, wave)
      else
        tellWithUndo(t`Added a copy to Pending`, {
          description: t`The finished job stays in Done.`,
          undo: () => {
            if (findJob(copy.id)?.phase !== copy.phase) {
              toast(movedOn(), { id: UNDONE_TOAST })
              return
            }
            store().remove(new Set([copy.id]))
            refreshNow()
          }
        })
    }
  }
}

export const moveJob = (jobId: string, to: JobColumn, wave?: number) => {
  const { world, board } = boardNow()
  const job = findJob(jobId)
  if (job) run(job, planMove(job, to, { world, board }), wave)
}

const setOrder = (ids: ReadonlyArray<string>) => {
  const places = new Map(ids.map((id, index) => [id, index]))
  // The group keeps the numbers it had, handed out anew and one apart at least.
  const numbers: Array<number> = []
  const taken = store().jobs.flatMap((job) => (places.has(job.id) ? [job.order] : []))
  for (const order of taken.toSorted((a, b) => a - b)) numbers.push(Math.max(order, (numbers.at(-1) ?? -Infinity) + 1))
  useJobs.setState((state) => ({
    jobs: state.jobs.map((job) => {
      const place = places.get(job.id)
      const order = place === undefined ? job.order : (numbers[place] ?? job.order)
      return order === job.order ? job : { ...job, order }
    })
  }))
}

const waveOfKey = (key: string | null) => (key?.startsWith('wave-') ? Number(key.slice('wave-'.length)) : null)

const idsIn = (column: JobColumn, groupKey: string) =>
  boardColumns(store().jobs, store().views, { projectId: null, search: '' })
    .find((candidate) => candidate.column === column)
    ?.groups.find((group) => group.key === groupKey)
    ?.jobs.map(({ job }) => job.id) ?? []

const moveInWaiting = (job: Job, target: DropTarget) => {
  if (job.phase.kind !== 'queued' || target.groupKey === null) return
  if (target.groupKey === 'planned') return changeWhen(job.id)
  const wave = waveOfKey(target.groupKey)
  if (wave === null) return
  const ids = idsIn('waiting', target.groupKey)
  if (wave !== job.wave) {
    const moved = queueAs(job, { wave, after: job.after, startAt: null })
    if (!moved) {
      loopRefused()
      return
    }
    tellMoved({ ...moved, message: t`Moved to wave ${wave}` })
  }
  setOrder(reorder(ids, job.id, target.beforeId))
  refreshNow()
}

// A card dropped with the mouse or the keyboard. The menu's moves name only a column.
export const dropJob = (jobId: string, target: DropTarget) => {
  const job = findJob(jobId)
  const view = store().views.get(jobId)
  if (!job || !view) return
  if (view.column !== target.column) return moveJob(jobId, target.column, waveOfKey(target.groupKey) ?? undefined)
  if (view.column === 'pending') {
    setOrder(reorder(idsIn('pending', 'all'), jobId, target.beforeId))
    refreshNow()
  } else if (view.column === 'waiting') moveInWaiting(job, target)
  else if (view.group === 'toReview' && target.groupKey === 'finished') finishJob(jobId)
}
