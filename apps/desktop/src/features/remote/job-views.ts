import { t } from '@lingui/core/macro'
import type {
  JobAsker,
  JobCard,
  JobCheckView,
  JobCounts,
  JobDetail,
  JobFactoryView,
  JobHandIn,
  JobLine,
  JobMergeRecord,
  JobOrigin,
  JobPoint,
  JobProof,
  JobRef,
  JobReviewView,
  JobTag,
  JobTagKind,
  JobsAway,
  ModelPick
} from '@mood-code/protocol'
import { askerName } from '@/features/bots/caps'
import { jobActions, mainAction } from '@/features/jobs/actions'
import { outsiderOf } from '@/features/jobs/asker'
import type { AwayReport } from '@/features/jobs/away'
import { rankOf } from '@/features/jobs/board'
import { jobNotes, stageStates } from '@/features/jobs/card-facts'
import { KIND_LABELS, LIMIT_RANGE, STAGE_LABELS } from '@/features/jobs/constants'
import type { FactoryState } from '@/features/jobs/engine'
import {
  awayLines,
  cardReasonLabel,
  eventLabel,
  factoryLabel,
  reasonLabel,
  undoCutOffLabel
} from '@/features/jobs/labels'
import type { LandRules } from '@/features/jobs/land'
import type { Overlap } from '@/features/jobs/overlaps'
import { hasStage } from '@/features/jobs/recipes'
import { checkLine, checkState, inputLabel, reviewLine, reviewState } from '@/features/jobs/results'
import type {
  FactoryLimits,
  HandInCheck,
  Job,
  JobChange,
  JobFacts,
  JobSource,
  JobView,
  MergeRecord
} from '@/features/jobs/types'
import { translate } from '@/lib/i18n'
import type { AgentKind } from '@/lib/ipc'
import { clipBytes } from './clip'
import { JOBS_AWAY_NAMED, JOB_FINDINGS_MAX, JOB_NOTE_MAX_BYTES, JOB_TEXT_MAX_BYTES } from './constants'
import { toModelPick } from './new-thread'

export type JobCardFacts = {
  // With the recipe as the card shows it, by the job's own kind.
  rules: LandRules
  overlaps: ReadonlyArray<Overlap> | undefined
  facts: JobFacts | null
  agent: AgentKind | null
  model: string | null
  hasThread: boolean
  // Its agent may stop for an approval while nobody is there.
  mayAsk: boolean
  now: number
}

const whole = (value: number) => (Number.isFinite(value) ? Math.round(value) : 0)

const count = (value: number) => Math.max(0, whole(value))

const clip = (text: string, maxBytes = JOB_TEXT_MAX_BYTES) => clipBytes(text, maxBytes).text

const RESULT_TAGS: Record<string, JobTagKind> = { report: 'report', check: 'check', review: 'review' }

const tagsOf = (job: Job, view: JobView, { rules, overlaps, mayAsk }: JobCardFacts): Array<JobTag> => [
  ...jobNotes(job, view, { rules, overlaps }).flatMap(({ kind, id, text, isWarning }): Array<JobTag> => {
    const tag = kind === 'result' ? RESULT_TAGS[id] : kind
    return tag === undefined ? [] : [{ kind: tag, text, warn: isWarning }]
  }),
  ...(mayAsk ? [{ kind: 'mayAsk' as const, text: t`Its agent may stop to ask`, warn: true }] : [])
]

const reasonOf = ({ group, reason }: JobView, now: number): JobCard['reason'] => {
  // The group says it already.
  if (reason === null || (reason.kind === 'finished' && reason.how === 'accepted')) return null
  const warn = group === 'needsYou' || reason.kind === 'startFailed'
  return { kind: reason.kind, text: clip(cardReasonLabel(reason, now), JOB_NOTE_MAX_BYTES), warn }
}

const mainOf = (job: Job, view: JobView): JobCard['main'] => {
  const main = mainAction(job, view)
  return main === null || main.kind === 'read' ? null : { action: main.kind, label: main.label }
}

const askerOf = (job: Job): JobAsker | null => {
  const asker = outsiderOf(job)
  return asker && { name: askerName(asker), access: asker.access, url: asker.url }
}

export const toJobCard = (job: Job, view: JobView, known: JobCardFacts): JobCard => {
  const { rules, facts, hasThread, now } = known
  const asker = askerOf(job)
  const note = view.column === 'implementing' ? (job.note?.text.trim() ?? '') : ''
  return {
    id: job.id,
    title: job.title,
    projectId: job.projectId,
    column: view.column,
    group: view.group,
    wave: job.wave,
    sort: [whole(rankOf({ job, view })), whole(job.order), whole(job.createdAt)],
    kind: job.kind,
    kindLabel: translate(KIND_LABELS[job.kind]),
    stages: stageStates(job, view, { recipe: rules.recipe, hasCommand: rules.command !== null }).map(
      ({ stage, state }) => ({ stage, label: translate(STAGE_LABELS[stage]), state })
    ),
    reason: reasonOf(view, now),
    ...(note !== '' && { note: clip(note, JOB_NOTE_MAX_BYTES) }),
    tags: tagsOf(job, view, known),
    agent: known.agent,
    model: known.model,
    workedMs: count(facts?.workedMs ?? 0),
    costUsd: facts?.costUsd ?? null,
    added: count(facts?.added ?? 0),
    removed: count(facts?.removed ?? 0),
    subThreads: count(view.subThreads),
    threadId: hasThread ? job.threadId : null,
    open: view.isOpen,
    readOnly: job.isReadOnly,
    main: mainOf(job, view),
    actions: jobActions(job, view, hasThread),
    ...(asker && { askedBy: asker })
  }
}

export const compareCards = (a: JobCard, b: JobCard) =>
  a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.sort[2] - b.sort[2] || (a.id < b.id ? -1 : 1)

export const toJobProof = (
  job: Job,
  change: JobChange | null,
  { rules, commit }: { rules: LandRules; commit?: string | null }
): JobProof => {
  const judged = { ...job, change }
  return {
    commit: commit ?? change?.snapshot ?? null,
    check: checkState(judged),
    checkText: checkLine(judged, rules.recipe).text,
    review: reviewState(judged),
    reviewText: reviewLine(judged, rules.recipe).text,
    files: count(change?.fileCount ?? 0),
    added: count(change?.added ?? 0),
    removed: count(change?.removed ?? 0)
  }
}

const pointsOf = ({ doneWhen, handIn, review }: Job): Array<JobPoint> => {
  const isReviewed = review?.verdict === 'pass' || review?.verdict === 'changes'
  const answerIn = (answers: ReadonlyArray<HandInCheck> | undefined, id: string) => {
    const found = answers?.find((answer) => answer.id === id)
    return found ? { met: found.met, proof: clip(found.proof, JOB_NOTE_MAX_BYTES) } : null
  }
  return doneWhen.map(({ id, text }) => ({
    id,
    text,
    agent: answerIn(handIn?.checks, id),
    reviewer: isReviewed ? answerIn(review?.checks, id) : null
  }))
}

const originOf = (source: JobSource | null): JobOrigin | null => {
  switch (source?.kind) {
    case undefined:
      return null
    case 'thread':
    case 'agent':
      return { type: source.kind, threadId: source.threadId, title: source.title }
    case 'job':
      return { type: 'job', jobId: source.jobId, title: source.title }
    case 'issue':
      return { type: 'issue', key: `#${source.number}`, url: source.url }
    case 'task':
      return { type: 'issue', key: source.key, url: source.url }
  }
}

const handInOf = ({ handIn, lastHandIn }: Job): JobHandIn | null => {
  const shown = handIn ?? lastHandIn
  const added = shown?.followUps.flatMap((title, at) => (shown.added?.includes(title) ? [at] : [])) ?? []
  return shown
    ? {
        at: shown.at,
        summary: clip(shown.summary),
        followUps: shown.followUps.map((title) => clip(title, JOB_NOTE_MAX_BYTES)),
        noChange: shown.noChange,
        outdated: handIn === null,
        ...(added.length > 0 && { addedFollowUps: added })
      }
    : null
}

const END_CHARS = Math.floor(JOB_TEXT_MAX_BYTES / 3)

// The end of an output says what failed. The cut may fall inside a surrogate pair.
const endOf = (text: string) =>
  text.length <= END_CHARS
    ? { text, truncated: false }
    : { text: text.slice(-END_CHARS).replace(/^[\uDC00-\uDFFF]/, ''), truncated: true }

const checkOf = (job: Job, view: JobView, { command, recipe }: LandRules): JobCheckView | null => {
  const { check, change } = job
  if (check === null && !hasStage(recipe, 'check')) return null
  const output = endOf(check?.output ?? '')
  const { reason } = view
  return {
    state: checkState(job),
    command,
    at: check?.at ?? null,
    code: check?.code ?? null,
    timedOut: check?.outcome === 'timedOut',
    durationMs: count(check?.durationMs ?? 0),
    output: output.text,
    outputTruncated: output.truncated,
    inputs: (change?.inputs ?? []).map((input) => ({
      path: input.path,
      text: inputLabel(input),
      detail: input.detail
    })),
    asksFor: reason?.kind === 'checkAsks' ? { by: reason.by, tree: change?.tree ?? null, at: change?.at ?? 0 } : null
  }
}

const reviewOf = (job: Job, hasReviewThread: boolean): JobReviewView | null => {
  const { review } = job
  if (review === null) return null
  return {
    state: reviewState(job),
    running: review.verdict === null,
    by: review.by,
    summary: clip(review.summary),
    findings: review.findings.slice(0, JOB_FINDINGS_MAX).map(({ severity, file, line, text }) => ({
      serious: severity === 'serious',
      file,
      line,
      text: clip(text, JOB_NOTE_MAX_BYTES)
    })),
    threadId: hasReviewThread ? review.threadId : null
  }
}

const problemOutputOf = ({ landing, change }: Job) => {
  const problem = landing?.problem
  const left = change?.notCommitted
  const text =
    problem?.kind === 'hookFailed'
      ? problem.text
      : problem?.kind === 'checkFailed'
        ? problem.output
        : problem?.kind === 'conflict'
          ? problem.files.join('\n')
          : left?.kind === 'hookFailed'
            ? left.text
            : ''
  return text.trim() === '' ? null : endOf(text).text
}

export type JobDetailFacts = {
  known: JobCardFacts
  recipeLabel: string
  hasChanges: boolean
  hasReviewThread: boolean
  titleOf: (jobId: string) => string | undefined
}

const refsOf = (ids: ReadonlyArray<string>, titleOf: JobDetailFacts['titleOf']): Array<JobRef> =>
  ids.flatMap((jobId) => {
    const title = titleOf(jobId)
    return title === undefined ? [] : [{ jobId, title }]
  })

export const toJobDetail = (job: Job, view: JobView, facts: JobDetailFacts): JobDetail => {
  const { known, recipeLabel, hasChanges, hasReviewThread, titleOf } = facts
  const { quote, work, plan, report, choice } = job
  const description = clipBytes(job.description, JOB_TEXT_MAX_BYTES)
  const picked: ModelPick | null = choice && toModelPick(choice)
  return {
    card: toJobCard(job, view, known),
    reasonText: view.reason && clip(reasonLabel(view.reason, known.now)),
    description: description.text,
    descriptionTruncated: description.truncated,
    quote: quote && { label: quote.label, url: quote.url, text: clip(quote.text) },
    imageCount: job.images.length,
    fileNames: job.files.map((file) => file.name),
    points: pointsOf(job),
    recipe: job.recipe,
    recipeLabel,
    reviewWanted: job.wantsReview,
    choice: picked,
    origin: originOf(job.source),
    askedBy: askerOf(job),
    textBy: job.textBy,
    after: refsOf(job.after, titleOf),
    startAt: job.startAt,
    branch: work?.branch ?? null,
    base: work?.base ?? null,
    plan: plan && { at: plan.at, text: clip(plan.text), approved: plan.isApproved },
    handIn: handInOf(job),
    report: report && { at: report.at, chars: report.chars },
    hasChanges,
    check: checkOf(job, view, known.rules),
    review: reviewOf(job, hasReviewThread),
    problemOutput: problemOutputOf(job),
    overlaps: (known.overlaps ?? []).map(({ file, others }) => ({
      file,
      jobs: others.map(({ id, title }) => ({ jobId: id, title }))
    })),
    timeline: job.timeline.map((event) => ({ at: event.at, text: clip(eventLabel(event), JOB_NOTE_MAX_BYTES) }))
  }
}

// The state of the whole board

type FactoryFacts = {
  factory: FactoryState
  isPaused: boolean
  limits: FactoryLimits
  running: number
  now: number
}

export const toFactoryView = ({ factory, isPaused, limits, running, now }: FactoryFacts): JobFactoryView => ({
  paused: isPaused,
  state: factory.kind,
  text: factoryLabel(factory, now),
  running,
  total: limits.total,
  perProject: limits.perProject,
  limitMax: LIMIT_RANGE.max
})

export const toCounts = (views: Iterable<JobView>): JobCounts => {
  const counts: JobCounts = { pending: 0, waiting: 0, implementing: 0, needsYou: 0, toReview: 0, finished: 0 }
  for (const { column, group } of views) {
    if (group === 'needsYou' || group === 'toReview' || group === 'finished') counts[group] += 1
    if (column !== 'done') counts[column] += 1
  }
  return counts
}

const firstLine = (text: string) => (text.split('\n')[0] ?? '').replaceAll('`', '')

export const toAway = (from: number, report: AwayReport, now: number): JobsAway => {
  const [readyText, needsYouText, spentText] = awayLines(report)
  const line = ({ id, title }: Job, text: string): JobLine => ({
    jobId: id,
    title,
    text: clip(text, JOB_NOTE_MAX_BYTES)
  })
  const { ready, needsYou, landed, added, next } = report
  const nextOf = (): JobsAway['next'] => {
    if (next === null) return null
    return next.kind === 'job'
      ? { type: 'job', jobId: next.job.id, title: next.job.title }
      : { type: 'landingBranch', projectId: next.night.projectId, branch: next.night.branch }
  }
  return {
    from,
    readyText,
    needsYouText,
    spentText,
    ready: ready.slice(0, JOBS_AWAY_NAMED).map((job) => line(job, firstLine(job.handIn?.summary ?? ''))),
    needsYou: needsYou.slice(0, JOBS_AWAY_NAMED).map(({ job, reason }) => line(job, reasonLabel(reason, now))),
    merged: landed.slice(0, JOBS_AWAY_NAMED).map((job) => line(job, job.landed?.target ?? '')),
    added,
    next: nextOf()
  }
}

export const toMergeRecord = (record: MergeRecord, titleOf: JobDetailFacts['titleOf']): JobMergeRecord => ({
  commit: record.commit,
  target: record.target,
  at: record.at,
  jobs: refsOf(
    record.jobs.map((job) => job.id),
    titleOf
  ),
  undoing: record.isUndoing,
  problem: record.cutOff && undoCutOffLabel(record.cutOff, record.target)
})
