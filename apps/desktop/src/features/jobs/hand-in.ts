import { JOB_KINDS, MAX_FINDINGS_CHARS, MAX_REPORT_CHARS, MAX_TITLE_CHARS, MAX_TOUCHES } from './constants'
import { hasObjections } from './gate'
import type { Finding, HandIn, HandInCheck, Job, JobCheck, JobKind, PlannedJob } from './types'

const MAX_SUMMARY_CHARS = 8000

const MAX_PROOF_CHARS = 2000

const MAX_FOLLOW_UPS = 20

const textOf = (raw: unknown, max: number) => (typeof raw === 'string' ? raw.trim().slice(0, max) : '')

const entriesOf = (raw: unknown) =>
  Array.isArray(raw)
    ? raw.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    : []

const textsOf = (raw: unknown, max: number) =>
  Array.isArray(raw) ? raw.map((entry) => textOf(entry, max)).filter((entry) => entry !== '') : []

// Every "Done when" point needs an answer, met or not, so nothing is passed over in silence.
const readPoints = (
  raw: unknown,
  doneWhen: ReadonlyArray<JobCheck>
): { checks: Array<HandInCheck>; missing: string | null } => {
  const answers = new Map(entriesOf(raw).map((entry) => [Number(entry.number), entry]))
  const checks = doneWhen.map((check, index) => {
    const answer = answers.get(index + 1)
    return {
      id: check.id,
      met: answer?.met === true,
      proof: textOf(answer?.proof, MAX_PROOF_CHARS)
    }
  })
  const missing = doneWhen.flatMap((point, index) =>
    checks[index]?.proof === '' ? [`${index + 1}. ${point.text}`] : []
  )
  return { checks, missing: missing.length === 0 ? null : missing.join('\n') }
}

export const readHandInArgs = (
  args: Record<string, unknown>,
  { doneWhen, isReadOnly }: Pick<Job, 'doneWhen' | 'isReadOnly'>,
  at: number
): { handIn: HandIn; report: string } | { refusal: string } => {
  const summary = textOf(args.summary, MAX_SUMMARY_CHARS)
  if (summary === '')
    return {
      refusal: 'job_hand_in needs a summary: what you built, or why nothing changed.'
    }
  const { checks, missing } = readPoints(args.doneWhen, doneWhen)
  if (missing !== null)
    return {
      refusal: `Not handed in yet. These "Done when" points have no answer with proof; send all points again with number, met and proof:\n${missing}`
    }
  const report = typeof args.report === 'string' ? args.report.trim() : ''
  if (report.length > MAX_REPORT_CHARS)
    return {
      refusal: `Not handed in yet. The report has ${report.length} characters, and at most ${MAX_REPORT_CHARS} are kept. Shorten it and hand in again.`
    }
  if (isReadOnly && report === '')
    return {
      refusal:
        'Not handed in yet. This job ends in a report: send the whole answer as Markdown in the report field. When a file has to change instead, call job_update with kind "code" and your findings.'
    }
  return {
    report,
    handIn: {
      at,
      summary,
      checks,
      followUps: textsOf(args.followUps, MAX_PROOF_CHARS).slice(0, MAX_FOLLOW_UPS),
      noChange: textOf(args.noChange, MAX_PROOF_CHARS) || null
    }
  }
}

type ToldKind = { kind: JobKind; findings: string }

// Null when the agent named none. Findings are refused rather than cut, or the next session would miss the end of them.
export const readKindArgs = (args: Record<string, unknown>): ToldKind | { refusal: string } | null => {
  const kind = JOB_KINDS.find((known) => known === args.kind)
  if (kind === undefined) return null
  const findings = typeof args.findings === 'string' ? args.findings.trim() : ''
  return findings.length > MAX_FINDINGS_CHARS
    ? {
        refusal: `The findings have ${findings.length} characters, and at most ${MAX_FINDINGS_CHARS} can go along. Shorten them and send them again.`
      }
    : { kind, findings }
}

const MAX_FINDINGS = 40

export type Verdict = {
  verdict: 'pass' | 'changes'
  summary: string
  findings: Array<Finding>
  checks: Array<HandInCheck>
}

const readFinding = (raw: Record<string, unknown>): Finding | null => {
  const text = textOf(raw.text, MAX_PROOF_CHARS)
  const line = Number(raw.line)
  return text === ''
    ? null
    : {
        // Anything that is not plainly minor is looked at again.
        severity: raw.severity === 'minor' ? 'minor' : 'serious',
        file: textOf(raw.file, 400) || null,
        line: Number.isInteger(line) && line > 0 ? line : null,
        text
      }
}

export const readReviewArgs = (
  args: Record<string, unknown>,
  doneWhen: ReadonlyArray<JobCheck>
): Verdict | { refusal: string } => {
  const summary = textOf(args.summary, MAX_SUMMARY_CHARS)
  if (args.verdict !== 'pass' && args.verdict !== 'changes')
    return { refusal: 'job_review needs a verdict: "pass" or "changes".' }
  if (summary === '')
    return {
      refusal: 'job_review needs a summary of what you think of the change.'
    }
  const { checks, missing } = readPoints(args.doneWhen, doneWhen)
  if (missing !== null)
    return {
      refusal: `No verdict yet. These "Done when" points have no answer with proof; send all points again with number, met and proof:\n${missing}`
    }
  const findings = entriesOf(args.findings)
    .flatMap((entry) => readFinding(entry) ?? [])
    .slice(0, MAX_FINDINGS)
  const objects = hasObjections({ findings, checks })
  if (args.verdict === 'changes' && !objects)
    return {
      refusal:
        'No verdict yet. "changes" needs at least one serious finding or one "Done when" point that is not met. If all you have is minor, the verdict is "pass" with those findings.'
    }
  return { verdict: objects ? 'changes' : 'pass', summary, findings, checks }
}

const MAX_DESCRIPTION_CHARS = 20_000

const MAX_POINT_CHARS = 1000

const MAX_POINTS = 20

const titleOf = (raw: unknown) => textOf(raw, 1000).replace(/\s+/g, ' ').slice(0, MAX_TITLE_CHARS)

const filesOf = (raw: unknown) =>
  textsOf(raw, 400)
    .map((path) => path.replace(/^\.\//, ''))
    .slice(0, MAX_TOUCHES)

export type ToldJob = {
  title: string
  description: string
  doneWhen: Array<string>
  files: Array<string>
}

export const readJobArgs = (args: Record<string, unknown>): ToldJob | { refusal: string } => {
  const title = titleOf(args.title)
  const description = textOf(args.description, MAX_DESCRIPTION_CHARS)
  if (title === '') return { refusal: 'job_create needs a title: what to do, in a few words.' }
  if (description === '')
    return {
      refusal: 'job_create needs a description. The agent that does the job sees nothing of this conversation.'
    }
  return {
    title,
    description,
    doneWhen: textsOf(args.doneWhen, MAX_POINT_CHARS).slice(0, MAX_POINTS),
    files: filesOf(args.files)
  }
}

const MAX_PLANNED_JOBS = 40

export const readPlanArgs = (
  args: Record<string, unknown>,
  newId: () => string
): { note: string; jobs: Array<PlannedJob> } | { refusal: string } => {
  const jobs = entriesOf(args.jobs)
    .slice(0, MAX_PLANNED_JOBS)
    .flatMap((entry): Array<PlannedJob> => {
      const title = titleOf(entry.title)
      const wave = Number(entry.wave)
      return title === ''
        ? []
        : [
            {
              id: newId(),
              isTicked: true,
              title,
              description: textOf(entry.description, MAX_DESCRIPTION_CHARS),
              doneWhen: textsOf(entry.doneWhen, MAX_POINT_CHARS).slice(0, MAX_POINTS),
              wave: Number.isInteger(wave) && wave >= 1 ? Math.min(wave, 99) : 1,
              files: filesOf(entry.files)
            }
          ]
    })
  if (jobs.length === 0) return { refusal: 'job_plan needs at least one job with a title.' }
  // A plan that starts at wave 3 or leaves one out would look as if something were missing.
  const waves = [...new Set(jobs.map((job) => job.wave))].toSorted((a, b) => a - b)
  return {
    note: textOf(args.note, MAX_PROOF_CHARS),
    jobs: jobs.map((job) => ({ ...job, wave: waves.indexOf(job.wave) + 1 })).toSorted((a, b) => a.wave - b.wave)
  }
}
