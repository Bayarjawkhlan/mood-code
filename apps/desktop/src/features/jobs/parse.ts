import { parseRequest } from '@/features/bots/caps'
import { linearRef } from '@/features/issues/linear'
import { parseChoice } from '@/features/models/utils'
import type { ProjectId, PromptImage, Thread } from '@/features/workspace/types'
import { RISK_RULES } from '@/lib/ipc'
import type { CheckInput } from '@/lib/ipc'
import { isRecord, numberOr, oneOf, parseList, stringOr } from '@/lib/parse'
import type { Json } from '@/lib/parse'
import {
  BUILT_IN_RECIPES,
  CHECKS_AT_ONCE,
  CHECK_MINUTES,
  DEFAULT_JOB_LIMITS,
  DEFAULT_LIMITS,
  FALLBACK_RECIPE,
  JOB_EVENT_KINDS,
  JOB_KINDS,
  KIND_SETTERS,
  LAND_MODES,
  LIMIT_RANGE,
  MAX_CHECKS,
  MAX_EVENTS,
  MAX_FINDINGS_CHARS,
  MAX_INSTRUCTIONS_CHARS,
  MAX_JOBS,
  MAX_RECIPES,
  MAX_TOUCHES,
  MAX_WAVE,
  STAGES,
  TRACKERS
} from './constants'
import { hasHandedIn, wouldLoop } from './engine'
import { NO_TRIES } from './gate'
import type {
  Breakdown,
  CheckRun,
  FactoryLimits,
  Finding,
  HandIn,
  HandInCheck,
  Job,
  JobChange,
  JobCheck,
  JobDraft,
  JobEditor,
  JobEvent,
  JobFacts,
  JobFile,
  JobLanded,
  JobLanding,
  JobLimits,
  JobMove,
  JobPhase,
  JobPlan,
  JobQuote,
  JobReport,
  JobSource,
  JobSpent,
  JobTries,
  JobWait,
  JobWork,
  LandMode,
  LandMove,
  LandProblem,
  LandShown,
  LandTidy,
  MergeRecord,
  Night,
  NotCommitted,
  PlannedJob,
  ProjectCheck,
  Recipe,
  ReviewRun
} from './types'

const textsOf = (raw: unknown) => parseList(raw, (entry) => (typeof entry === 'string' ? entry : null))

const countOr = <T>(raw: unknown, fallback: T) => {
  const count = numberOr(raw, null)
  return count === null || count < 0 ? fallback : count
}

const parseImage = (raw: unknown): PromptImage | null =>
  isRecord(raw) && typeof raw.mediaType === 'string' && typeof raw.dataBase64 === 'string'
    ? {
        name: stringOr(raw.name, 'image'),
        mediaType: raw.mediaType,
        dataBase64: raw.dataBase64
      }
    : null

const parseFile = (raw: unknown): JobFile | null =>
  isRecord(raw) && typeof raw.path === 'string'
    ? {
        path: raw.path,
        name: stringOr(raw.name, raw.path),
        isDir: raw.isDir === true,
        size: countOr(raw.size, 0)
      }
    : null

const parseCheck = (raw: unknown): JobCheck | null =>
  isRecord(raw) && typeof raw.id === 'string' && typeof raw.text === 'string' && raw.text.trim() !== ''
    ? { id: raw.id, text: raw.text }
    : null

const parseQuote = (raw: unknown): JobQuote | null =>
  isRecord(raw) && typeof raw.text === 'string'
    ? {
        label: stringOr(raw.label, ''),
        url: stringOr(raw.url, null),
        text: raw.text
      }
    : null

// Something saved that cannot be read is still somebody's, never the owner's.
const parseAsker = (raw: unknown) => (raw == null ? null : parseRequest(isRecord(raw) ? raw : {}))

const parseSource = (raw: unknown): JobSource | null => {
  if (!isRecord(raw)) return null
  switch (raw.kind) {
    case 'thread':
    case 'agent':
      return typeof raw.threadId === 'string'
        ? {
            kind: raw.kind,
            threadId: raw.threadId,
            title: stringOr(raw.title, '')
          }
        : null
    case 'issue': {
      const number = numberOr(raw.number, null)
      return number !== null && typeof raw.url === 'string' ? { kind: 'issue', number, url: raw.url } : null
    }
    case 'task': {
      const tracker = oneOf(raw.tracker, TRACKERS, null)
      const url = stringOr(raw.url, '')
      const key = linearRef(url)?.key
      if (tracker === null || key === undefined || key !== raw.key) return null
      const id = stringOr(raw.id, '')
      return { kind: 'task', tracker, ...(id === '' ? {} : { id }), key, url }
    }
    case 'job':
      return typeof raw.jobId === 'string' ? { kind: 'job', jobId: raw.jobId, title: stringOr(raw.title, '') } : null
    default:
      return null
  }
}

const parsePhase = (raw: unknown, at: number): JobPhase => {
  if (!isRecord(raw)) return { kind: 'pending', at }
  const since = numberOr(raw.at, at)
  switch (raw.kind) {
    case 'queued':
    case 'running':
    case 'stopped':
    case 'handedIn':
      return { kind: raw.kind, at: since }
    case 'paused':
      return {
        kind: 'paused',
        at: since,
        why: oneOf(raw.why, ['user', 'interrupted', 'time', 'tokens', 'cost'], 'user')
      }
    case 'finished':
      return {
        kind: 'finished',
        at: since,
        how: oneOf(raw.how, ['accepted', 'merged', 'anotherWay', 'notNeeded'], 'accepted')
      }
    default:
      return { kind: 'pending', at: since }
  }
}

const parseHandInCheck = (raw: unknown): HandInCheck | null =>
  isRecord(raw) && typeof raw.id === 'string'
    ? { id: raw.id, met: raw.met === true, proof: stringOr(raw.proof, '') }
    : null

const parseHandIn = (raw: unknown): HandIn | null =>
  isRecord(raw) && typeof raw.summary === 'string'
    ? {
        at: numberOr(raw.at, 0),
        summary: raw.summary,
        checks: parseList(raw.checks, parseHandInCheck),
        followUps: textsOf(raw.followUps),
        ...(Array.isArray(raw.added) && { added: textsOf(raw.added) }),
        noChange: stringOr(raw.noChange, null)
      }
    : null

const parseInput = (raw: unknown): CheckInput | null => {
  if (!isRecord(raw) || typeof raw.path !== 'string') return null
  const why = oneOf(raw.why, ['script', 'config', 'named', 'testDeleted', 'testSkipped'], null)
  return why ? { path: raw.path, why, detail: stringOr(raw.detail, null) } : null
}

const parseNotCommitted = (raw: unknown): NotCommitted | null => {
  if (!isRecord(raw)) return null
  const text = stringOr(raw.text, '')
  if (raw.kind === 'unfinished')
    return { kind: 'unfinished', text: oneOf(text, ['merge', 'rebase', 'cherryPick', 'revert', 'bisect'], 'other') }
  return { kind: oneOf(raw.kind, ['hookFailed', 'otherBranch', 'tooLarge', 'asker'], 'hookFailed'), text }
}

const parseChange = (raw: unknown): JobChange | null =>
  isRecord(raw)
    ? {
        at: numberOr(raw.at, 0),
        tree: stringOr(raw.tree, null),
        added: countOr(raw.added, 0),
        removed: countOr(raw.removed, 0),
        fileCount: countOr(raw.fileCount, 0),
        files: textsOf(raw.files),
        inputs: parseList(raw.inputs, parseInput),
        problem: stringOr(raw.problem, null),
        snapshot: stringOr(raw.snapshot, null),
        notCommitted: parseNotCommitted(raw.notCommitted),
        isOnBase: raw.isOnBase === true,
        kind: oneOf(raw.kind, JOB_KINDS, null)
      }
    : null

// A result that cannot be read is no result: the check and the review run again.
const parseCheckRun = (raw: unknown): CheckRun | null => {
  if (!isRecord(raw) || typeof raw.command !== 'string') return null
  const outcome = oneOf(raw.outcome, ['passed', 'failed', 'timedOut', 'broken', 'onlyThere'], null)
  return outcome === null
    ? null
    : {
        at: numberOr(raw.at, 0),
        tree: stringOr(raw.tree, null),
        command: raw.command,
        outcome,
        code: numberOr(raw.code, null),
        output: stringOr(raw.output, ''),
        durationMs: countOr(raw.durationMs, 0)
      }
}

const parseFinding = (raw: unknown): Finding | null =>
  isRecord(raw) && typeof raw.text === 'string'
    ? {
        severity: oneOf(raw.severity, ['serious', 'minor'], 'serious'),
        file: stringOr(raw.file, null),
        line: numberOr(raw.line, null),
        text: raw.text
      }
    : null

// A reviewer that was still reading went away with the app, so there is nothing to wait for: a new one starts.
const parseReview = (raw: unknown): ReviewRun | null => {
  if (!isRecord(raw) || typeof raw.threadId !== 'string') return null
  const verdict = oneOf(raw.verdict, ['pass', 'changes', 'none'], null)
  return verdict === null
    ? null
    : {
        at: numberOr(raw.at, 0),
        tree: stringOr(raw.tree, null),
        threadId: raw.threadId,
        instanceId: stringOr(raw.instanceId, ''),
        by: stringOr(raw.by, ''),
        verdict,
        summary: stringOr(raw.summary, ''),
        findings: parseList(raw.findings, parseFinding),
        checks: parseList(raw.checks, parseHandInCheck)
      }
}

const parseTries = (raw: unknown): JobTries =>
  isRecord(raw)
    ? {
        checkFixes: countOr(raw.checkFixes, 0),
        reviewFixes: countOr(raw.reviewFixes, 0),
        empty: countOr(raw.empty, 0),
        commits: countOr(raw.commits, 0),
        merges: countOr(raw.merges, 0),
        checks: countOr(raw.checks, 0),
        reads: countOr(raw.reads, 0),
        reviews: countOr(raw.reviews, 0)
      }
    : NO_TRIES

const parseMove = (raw: unknown): LandMove | null =>
  isRecord(raw) && typeof raw.from === 'string' && typeof raw.commit === 'string'
    ? { from: raw.from, commit: raw.commit, ...(raw.isFirst === true && { isFirst: true }) }
    : null

// Only the kinds nothing but a click takes further are kept; every other one is found out again from Git.
const parseLandProblem = (raw: unknown): LandProblem | null => {
  if (!isRecord(raw)) return null
  switch (raw.kind) {
    case 'conflict':
      return { kind: 'conflict', files: textsOf(raw.files) }
    case 'hookFailed':
      return { kind: 'hookFailed', text: stringOr(raw.text, '') }
    case 'checkFailed':
      return { kind: 'checkFailed', output: stringOr(raw.output, '') }
    case 'notCommitted': {
      const what = parseNotCommitted(raw.what)
      return what ? { kind: 'notCommitted', what } : { kind: 'failed', text: '' }
    }
    case 'left':
      return { kind: 'left', folder: stringOr(raw.folder, ''), paths: textsOf(raw.paths) }
    case 'nothing':
    case 'keepsMoving':
    case 'changed':
      return { kind: raw.kind }
    case 'cutOff':
      return { kind: 'cutOff', obstacle: null, left: textsOf(raw.left) }
    default:
      return { kind: 'failed', text: stringOr(raw.text, '') }
  }
}

const parseShown = (raw: unknown): LandShown | null =>
  isRecord(raw) ? { commit: stringOr(raw.commit, null), tree: stringOr(raw.tree, null) } : null

const isBlocked = (raw: Record<string, unknown>) => isRecord(raw.problem) && raw.problem.kind === 'blocked'

// What stood in the way is looked up again. A merge the owner asked for and saw stop must not start by itself days later.
const parseLanding = (raw: unknown): JobLanding | null =>
  isRecord(raw) &&
  typeof raw.target === 'string' &&
  !(isBlocked(raw) && raw.by !== 'rule' && parseMove(raw.move) === null)
    ? {
        at: numberOr(raw.at, 0),
        by: oneOf(raw.by, ['owner', 'rule'], 'rule'),
        target: raw.target,
        isAsIs: raw.isAsIs === true,
        shown: parseShown(raw.shown),
        move: parseMove(raw.move),
        rounds: countOr(raw.rounds, 0),
        batch: stringOr(raw.batch, null),
        problem: isBlocked(raw) ? null : parseLandProblem(raw.problem)
      }
    : null

const parseLanded = (raw: unknown): JobLanded | null => {
  const move = parseMove(raw)
  return move && isRecord(raw) && typeof raw.target === 'string'
    ? { ...move, at: numberOr(raw.at, 0), target: raw.target }
    : null
}

const parseRisk = (raw: unknown): Job['risk'] =>
  isRecord(raw) && typeof raw.commit === 'string'
    ? {
        commit: raw.commit,
        // A rule this version does not know still holds the job back.
        found: parseList(raw.found, (entry) =>
          isRecord(entry)
            ? {
                rule: oneOf(entry.rule, RISK_RULES, 'unknownKind'),
                path: stringOr(entry.path, null),
                count: numberOr(entry.count, 1)
              }
            : null
        )
      }
    : null

const parseTidy = (raw: unknown): LandTidy | null => {
  const move = isRecord(raw) ? parseMove(raw.move) : null
  if (!isRecord(raw) || !move || typeof raw.projectId !== 'string' || typeof raw.target !== 'string') return null
  return {
    projectId: raw.projectId,
    by: oneOf(raw.by, ['owner', 'rule'], 'owner'),
    target: raw.target,
    batch: stringOr(raw.batch, null),
    move,
    jobId: stringOr(raw.jobId, null),
    night: stringOr(raw.night, null),
    isUndo: raw.isUndo === true,
    triedAt: null
  }
}

export const parseTidies = (raw: unknown, known: Known) =>
  parseList(raw, parseTidy).filter(({ projectId }) => known.projectIds.has(projectId))

const parseNight = (raw: unknown): Night | null =>
  isRecord(raw) && typeof raw.projectId === 'string' && typeof raw.branch === 'string' && typeof raw.base === 'string'
    ? {
        projectId: raw.projectId,
        branch: raw.branch,
        base: raw.base,
        at: numberOr(raw.at, 0),
        lastAt: numberOr(raw.lastAt, 0),
        finish: isRecord(raw.finish) ? parseLanding({ ...raw.finish, target: raw.base }) : null
      }
    : null

export const parseNights = (raw: unknown, known: Known) =>
  parseList(raw, parseNight).filter(({ projectId }) => known.projectIds.has(projectId))

export const parseLandModes = (raw: unknown, known: Known): Record<string, LandMode> =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).flatMap(([projectId, mode]) =>
      known.projectIds.has(projectId) ? [[projectId, oneOf(mode, LAND_MODES, 'ask')]] : []
    )
  )

const parseMerge = (raw: unknown): MergeRecord | null => {
  const landed = parseLanded(raw)
  if (!landed || !isRecord(raw)) return null
  const jobs = parseList(raw.jobs, (entry) =>
    isRecord(entry) &&
    typeof entry.id === 'string' &&
    typeof entry.branch === 'string' &&
    typeof entry.commit === 'string'
      ? { id: entry.id, branch: entry.branch, commit: entry.commit }
      : null
  )
  return {
    ...landed,
    batch: stringOr(raw.batch, null),
    jobs,
    night: parseNight(raw.night),
    moved: textsOf(raw.moved),
    isUndoing: raw.isUndoing === true,
    cutOff: isRecord(raw.cutOff) ? { obstacle: null, left: textsOf(raw.cutOff.left) } : null
  }
}

export const parseMerges = (raw: unknown, known: Known): Record<string, MergeRecord> =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).flatMap(([projectId, entry]) => {
      const record = known.projectIds.has(projectId) ? parseMerge(entry) : null
      return record ? [[projectId, record]] : []
    })
  )

const parsePlan = (raw: unknown): JobPlan | null =>
  isRecord(raw) && typeof raw.text === 'string'
    ? {
        at: numberOr(raw.at, 0),
        text: raw.text,
        isApproved: raw.isApproved === true
      }
    : null

const parseReport = (raw: unknown): JobReport | null => {
  const at = isRecord(raw) ? numberOr(raw.at, null) : null
  return isRecord(raw) && at !== null ? { at, chars: countOr(raw.chars, 0) } : null
}

const parseJobMove = (raw: unknown): JobMove | null =>
  isRecord(raw)
    ? {
        at: numberOr(raw.at, 0),
        why: typeof raw.why === 'string' ? raw.why : null,
        findings: stringOr(raw.findings, '').slice(0, MAX_FINDINGS_CHARS)
      }
    : null

const parseNote = (raw: unknown): Job['note'] =>
  isRecord(raw) && typeof raw.text === 'string'
    ? {
        at: numberOr(raw.at, 0),
        stage: oneOf(raw.stage, ['plan', 'build'] as const, null),
        text: raw.text
      }
    : null

const parseWork = (raw: unknown): JobWork | null =>
  isRecord(raw) && typeof raw.base === 'string' && typeof raw.branch === 'string'
    ? { base: raw.base, branch: raw.branch, path: stringOr(raw.path, null) }
    : null

const parseFacts = (raw: unknown): JobFacts | null =>
  isRecord(raw)
    ? {
        added: countOr(raw.added, 0),
        removed: countOr(raw.removed, 0),
        files: countOr(raw.files, 0),
        tokens: countOr(raw.tokens, null),
        costUsd: countOr(raw.costUsd, null),
        workedMs: countOr(raw.workedMs, 0)
      }
    : null

const parseLimits = (raw: unknown): JobLimits => {
  if (!isRecord(raw)) return DEFAULT_JOB_LIMITS
  return {
    minutes: countOr(raw.minutes, null),
    tokens: countOr(raw.tokens, null),
    costUsd: countOr(raw.costUsd, null)
  }
}

const parseWait = (raw: unknown): JobWait | null => {
  const from = isRecord(raw) ? numberOr(raw.from, null) : null
  return isRecord(raw) && from !== null ? { from, to: numberOr(raw.to, null) } : null
}

const parseSpent = (raw: unknown): JobSpent | null =>
  isRecord(raw)
    ? { workedMs: countOr(raw.workedMs, 0), tokens: countOr(raw.tokens, 0), costUsd: countOr(raw.costUsd, 0) }
    : null

const parseEvent = (raw: unknown): JobEvent | null => {
  if (!isRecord(raw)) return null
  const kind = oneOf(raw.kind, JOB_EVENT_KINDS, null)
  return kind ? { at: numberOr(raw.at, 0), kind, text: stringOr(raw.text, null) } : null
}

const parseWave = (raw: unknown) => {
  const wave = numberOr(raw, null)
  return wave !== null && Number.isInteger(wave) && wave >= 1 ? Math.min(wave, MAX_WAVE) : null
}

type Known = { projectIds: ReadonlySet<string> }

const parseDraft = (raw: Json, known: Known): JobDraft => {
  const projectId = stringOr(raw.projectId, null)
  return {
    title: stringOr(raw.title, ''),
    description: stringOr(raw.description, ''),
    images: parseList(raw.images, parseImage),
    files: parseList(raw.files, parseFile),
    quote: parseQuote(raw.quote),
    doneWhen: parseList(raw.doneWhen, parseCheck).slice(0, MAX_CHECKS),
    projectId: projectId !== null && known.projectIds.has(projectId) ? (projectId as ProjectId) : null,
    recipe: stringOr(raw.recipe, FALLBACK_RECIPE),
    kind: oneOf(raw.kind, JOB_KINDS, 'code'),
    kindBy: oneOf(raw.kindBy, KIND_SETTERS, 'guess'),
    wantsReview: raw.wantsReview !== false,
    choice: parseChoice(raw.choice),
    limits: parseLimits(raw.limits),
    source: parseSource(raw.source),
    request: parseAsker(raw.request),
    textBy: stringOr(raw.textBy, null),
    touches: textsOf(raw.touches).slice(0, MAX_TOUCHES)
  }
}

// An edit of a job that is gone goes on as a new one.
export const parseEditor = (raw: unknown, known: Known, jobIds: ReadonlySet<string>): JobEditor | null => {
  if (!isRecord(raw) || !isRecord(raw.draft) || !isRecord(raw.saved)) return null
  const jobId = stringOr(raw.jobId, null)
  return {
    jobId: jobId !== null && jobIds.has(jobId) ? jobId : null,
    draft: parseDraft(raw.draft, known),
    saved: parseDraft(raw.saved, known)
  }
}

export const parseDrafts = (raw: unknown, jobIds: ReadonlySet<string>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).flatMap(([key, text]) => {
      const jobId = key.split(':')[1]
      return typeof text === 'string' && (jobId === undefined || jobIds.has(jobId)) ? [[key, text]] : []
    })
  )

const parseJob = (raw: unknown, known: Known, now: number): Job | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string') return null
  const createdAt = numberOr(raw.createdAt, now)
  const phase = parsePhase(raw.phase, createdAt)
  const startAt = numberOr(raw.startAt, null)
  const wave = parseWave(raw.wave)
  return {
    ...parseDraft(raw, known),
    id: raw.id,
    // A waiting job with neither a wave nor a time would sit in no group.
    wave: phase.kind === 'queued' && wave === null && startAt === null ? 1 : wave,
    after: textsOf(raw.after),
    without: textsOf(raw.without),
    startAt,
    isDue: raw.isDue === true,
    granted: parseSpent(raw.granted),
    waits: parseList(raw.waits, parseWait),
    readSpent: parseSpent(raw.readSpent),
    order: numberOr(raw.order, 0),
    phase,
    startError: stringOr(raw.startError, null),
    threadId: stringOr(raw.threadId, null),
    work: parseWork(raw.work),
    isReadOnly: raw.isReadOnly === true,
    move: parseJobMove(raw.move),
    report: parseReport(raw.report),
    handIn: parseHandIn(raw.handIn),
    lastHandIn: parseHandIn(raw.lastHandIn),
    handInAskedAt: numberOr(raw.handInAskedAt, null),
    baseCommit: stringOr(raw.baseCommit, null),
    change: parseChange(raw.change),
    check: parseCheckRun(raw.check),
    review: parseReview(raw.review),
    tries: parseTries(raw.tries),
    // Jobs saved before the field was there still say it in one of the other two.
    hadObjection:
      raw.hadObjection === true ||
      parseTries(raw.tries).reviewFixes > 0 ||
      parseReview(raw.review)?.verdict === 'changes',
    landing: parseLanding(raw.landing),
    landed: parseLanded(raw.landed),
    risk: parseRisk(raw.risk),
    isHeldBack: raw.isHeldBack === true,
    bringsOthers: raw.bringsOthers === true,
    mayPush: raw.mayPush === true,
    nextBase: stringOr(raw.nextBase, null),
    plan: parsePlan(raw.plan),
    note: parseNote(raw.note),
    interruptions: countOr(raw.interruptions, 0),
    facts: parseFacts(raw.facts),
    checkYes: isRecord(raw.checkYes)
      ? { tree: stringOr(raw.checkYes.tree, null), at: numberOr(raw.checkYes.at, 0) }
      : null,
    timeline: parseList(raw.timeline, parseEvent).slice(-MAX_EVENTS),
    createdAt,
    startedAt: numberOr(raw.startedAt, null),
    endedAt: numberOr(raw.endedAt, null)
  }
}

// Two entries with one id, two jobs on one thread, links to jobs that are gone and circles are all repaired here, so
// the engine never meets them.
export const parseJobs = (raw: unknown, known: Known, now: number): Array<Job> => {
  const ids = new Set<string>()
  const threads = new Set<string>()
  const jobs = parseList(raw, (entry) => parseJob(entry, known, now))
    .filter((job) => !ids.has(job.id) && ids.add(job.id))
    .slice(0, MAX_JOBS)
    .map((job) => {
      if (job.threadId === null) return job
      if (threads.has(job.threadId))
        return {
          ...job,
          threadId: null,
          phase: { kind: 'pending' as const, at: now }
        }
      threads.add(job.threadId)
      return job
    })
  const linked = jobs.map((job) => ({
    ...job,
    after: job.after.filter((id) => ids.has(id) && id !== job.id),
    without: job.without.filter((id) => ids.has(id))
  }))
  return linked.map((job) => (job.after.length > 0 && wouldLoop(linked, job) ? { ...job, after: [] } : job))
}

type Range = { min: number; max: number }

export const clampTo = ({ min, max }: Range, value: number) => Math.min(max, Math.max(min, Math.round(value)))

const inRange = (raw: unknown, fallback: number, range: Range = LIMIT_RANGE) => clampTo(range, numberOr(raw, fallback))

export const parseReviews = (raw: unknown, known: Known): Record<string, boolean> =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).flatMap(([projectId, wantsReview]) =>
      known.projectIds.has(projectId) && typeof wantsReview === 'boolean' ? [[projectId, wantsReview]] : []
    )
  )

export const parseTeamProjects = (raw: unknown, known: Known): Record<string, ProjectId> =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).flatMap(([teamId, projectId]) =>
      typeof projectId === 'string' && known.projectIds.has(projectId) ? [[teamId, projectId as ProjectId]] : []
    )
  )

export const parseChecksAtOnce = (raw: unknown) => inRange(raw, CHECKS_AT_ONCE.usual, CHECKS_AT_ONCE)

const parseRecipe = (raw: unknown): Recipe | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null
  if (BUILT_IN_RECIPES.some(({ id }) => id === raw.id)) return null
  const on = new Set(textsOf(raw.stages))
  return {
    id: raw.id,
    name: raw.name,
    stages: STAGES.filter((stage) => stage === 'build' || on.has(stage)),
    planAsks: raw.planAsks === true,
    splits: raw.splits === true,
    instructions: stringOr(raw.instructions, '').slice(0, MAX_INSTRUCTIONS_CHARS),
    reviewer: parseChoice(raw.reviewer)
  }
}

export const parseRecipes = (raw: unknown): Array<Recipe> => {
  const ids = new Set<string>()
  return parseList(raw, parseRecipe)
    .filter(({ id }) => !ids.has(id) && ids.add(id))
    .slice(0, MAX_RECIPES)
}

export const parseProjectChecks = (raw: unknown, known: Known): Record<string, ProjectCheck> =>
  Object.fromEntries(
    Object.entries(isRecord(raw) ? raw : {}).flatMap(([projectId, check]) =>
      known.projectIds.has(projectId) && isRecord(check) && typeof check.command === 'string' && check.command.trim()
        ? [
            [
              projectId,
              {
                command: check.command,
                minutes: inRange(check.minutes, CHECK_MINUTES.usual, CHECK_MINUTES),
                confirmedAt: numberOr(check.confirmedAt, 0)
              }
            ]
          ]
        : []
    )
  )

const parsePlanned = (raw: unknown): PlannedJob | null =>
  isRecord(raw) && typeof raw.id === 'string' && typeof raw.title === 'string'
    ? {
        id: raw.id,
        isTicked: raw.isTicked !== false,
        title: raw.title,
        description: stringOr(raw.description, ''),
        doneWhen: textsOf(raw.doneWhen),
        wave: parseWave(raw.wave) ?? 1,
        files: textsOf(raw.files)
      }
    : null

export const parseBreakdown = (raw: unknown, known: Known): Breakdown | null => {
  if (!isRecord(raw) || typeof raw.projectId !== 'string' || !known.projectIds.has(raw.projectId)) return null
  const jobs = Array.isArray(raw.jobs) ? parseList(raw.jobs, parsePlanned) : null
  return {
    at: numberOr(raw.at, 0),
    projectId: raw.projectId as ProjectId,
    goal: stringOr(raw.goal, ''),
    threadId: stringOr(raw.threadId, null),
    // Empty: its agent went away with the app.
    problem: jobs === null ? stringOr(raw.problem, '') : null,
    note: stringOr(raw.note, ''),
    jobs
  }
}

export const parseFactoryLimits = (raw: Json): FactoryLimits => ({
  total: inRange(raw.total, DEFAULT_LIMITS.total),
  perProject: inRange(raw.perProject, DEFAULT_LIMITS.perProject)
})

// A job whose agent worked when the app went away. `working` was written with the same save as the threads.
export const markInterrupted = (
  jobs: ReadonlyArray<Job>,
  working: ReadonlySet<string>,
  threads: ReadonlyArray<Thread>,
  now: number
): Array<Job> => {
  const byId = new Map(threads.map((thread) => [thread.id, thread]))
  return jobs.map((job) => {
    const thread = job.threadId === null ? undefined : byId.get(job.threadId)
    const wasStarting = job.phase.kind === 'running' && job.threadId === null
    if (!wasStarting && !working.has(job.id)) return job
    // Its hand-in is in, so its agent has nothing to go on with. The check and the review start again by themselves.
    if (job.handIn !== null && thread && hasHandedIn(job, thread)) return job
    return {
      ...job,
      phase: { kind: 'paused', at: now, why: 'interrupted' },
      interruptions: job.interruptions + 1,
      handInAskedAt: null,
      timeline: [...job.timeline, { at: now, kind: 'interrupted' as const, text: null }].slice(-MAX_EVENTS)
    }
  })
}
