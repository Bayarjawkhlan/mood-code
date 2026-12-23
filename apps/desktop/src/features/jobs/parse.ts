import { parseChoice } from '@/features/models/utils'
import type { ProjectId, PromptImage, Thread } from '@/features/workspace/types'
import { isRecord, numberOr, oneOf, parseList, stringOr } from '@/lib/parse'
import type { Json } from '@/lib/parse'
import {
  DEFAULT_LIMITS,
  DEFAULT_RECIPE,
  DEFAULT_TIME_LIMIT_MINUTES,
  JOB_EVENT_KINDS,
  LIMIT_RANGE,
  MAX_CHECKS,
  MAX_EVENTS,
  MAX_JOBS,
  MAX_WAVE
} from './constants'
import { hasHandedIn, wouldLoop } from './engine'
import type {
  FactoryLimits,
  HandIn,
  HandInCheck,
  Job,
  JobCheck,
  JobEvent,
  JobFacts,
  JobFile,
  JobLimits,
  JobPhase,
  JobQuote,
  JobSource,
  JobWork
} from './types'

const textsOf = (raw: unknown) => parseList(raw, (entry) => (typeof entry === 'string' ? entry : null))

const countOr = <T>(raw: unknown, fallback: T) => {
  const count = numberOr(raw, null)
  return count === null || count < 0 ? fallback : count
}

const parseImage = (raw: unknown): PromptImage | null =>
  isRecord(raw) && typeof raw.mediaType === 'string' && typeof raw.dataBase64 === 'string'
    ? { name: stringOr(raw.name, 'image'), mediaType: raw.mediaType, dataBase64: raw.dataBase64 }
    : null

const parseFile = (raw: unknown): JobFile | null =>
  isRecord(raw) && typeof raw.path === 'string'
    ? { path: raw.path, name: stringOr(raw.name, raw.path), isDir: raw.isDir === true, size: countOr(raw.size, 0) }
    : null

const parseCheck = (raw: unknown): JobCheck | null =>
  isRecord(raw) && typeof raw.id === 'string' && typeof raw.text === 'string' && raw.text.trim() !== ''
    ? { id: raw.id, text: raw.text }
    : null

const parseQuote = (raw: unknown): JobQuote | null =>
  isRecord(raw) && typeof raw.text === 'string'
    ? { label: stringOr(raw.label, ''), url: stringOr(raw.url, null), text: raw.text }
    : null

const parseSource = (raw: unknown): JobSource | null => {
  if (!isRecord(raw)) return null
  switch (raw.kind) {
    case 'thread':
      return typeof raw.threadId === 'string'
        ? { kind: 'thread', threadId: raw.threadId, title: stringOr(raw.title, '') }
        : null
    case 'issue': {
      const number = numberOr(raw.number, null)
      return number !== null && typeof raw.url === 'string' ? { kind: 'issue', number, url: raw.url } : null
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
      return { kind: 'paused', at: since, why: oneOf(raw.why, ['user', 'interrupted'], 'user') }
    case 'finished':
      return { kind: 'finished', at: since, how: oneOf(raw.how, ['accepted', 'anotherWay', 'notNeeded'], 'accepted') }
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
        followUps: textsOf(raw.followUps)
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
  if (!isRecord(raw)) return { minutes: DEFAULT_TIME_LIMIT_MINUTES, tokens: null, costUsd: null }
  return {
    minutes: countOr(raw.minutes, null),
    tokens: countOr(raw.tokens, null),
    costUsd: countOr(raw.costUsd, null)
  }
}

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

const parseJob = (raw: unknown, known: Known, now: number): Job | null => {
  if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.title !== 'string') return null
  const createdAt = numberOr(raw.createdAt, now)
  const projectId = stringOr(raw.projectId, null)
  const phase = parsePhase(raw.phase, createdAt)
  const startAt = numberOr(raw.startAt, null)
  const wave = parseWave(raw.wave)
  return {
    id: raw.id,
    title: raw.title,
    description: stringOr(raw.description, ''),
    images: parseList(raw.images, parseImage),
    files: parseList(raw.files, parseFile),
    quote: parseQuote(raw.quote),
    doneWhen: parseList(raw.doneWhen, parseCheck).slice(0, MAX_CHECKS),
    projectId: projectId !== null && known.projectIds.has(projectId) ? (projectId as ProjectId) : null,
    recipe: stringOr(raw.recipe, DEFAULT_RECIPE),
    choice: parseChoice(raw.choice),
    // A waiting job with neither a wave nor a time would sit in no group.
    wave: phase.kind === 'queued' && wave === null && startAt === null ? 1 : wave,
    after: textsOf(raw.after),
    without: textsOf(raw.without),
    startAt,
    isDue: raw.isDue === true,
    limits: parseLimits(raw.limits),
    order: numberOr(raw.order, 0),
    phase,
    startError: stringOr(raw.startError, null),
    threadId: stringOr(raw.threadId, null),
    work: parseWork(raw.work),
    handIn: parseHandIn(raw.handIn),
    lastHandIn: parseHandIn(raw.lastHandIn),
    handInAskedAt: numberOr(raw.handInAskedAt, null),
    interruptions: countOr(raw.interruptions, 0),
    facts: parseFacts(raw.facts),
    source: parseSource(raw.source),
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
      if (threads.has(job.threadId)) return { ...job, threadId: null, phase: { kind: 'pending' as const, at: now } }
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

const inRange = (raw: unknown, fallback: number) => {
  const value = numberOr(raw, fallback)
  return Math.min(LIMIT_RANGE.max, Math.max(LIMIT_RANGE.min, Math.round(value)))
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
    // Its hand-in is in; what was cut off was only talk about it.
    if (job.handIn !== null && thread && hasHandedIn(job, thread))
      return { ...job, phase: { kind: 'handedIn', at: job.handIn.at } }
    return {
      ...job,
      phase: { kind: 'paused', at: now, why: 'interrupted' },
      interruptions: job.interruptions + 1,
      handInAskedAt: null,
      timeline: [...job.timeline, { at: now, kind: 'interrupted' as const, text: null }].slice(-MAX_EVENTS)
    }
  })
}
