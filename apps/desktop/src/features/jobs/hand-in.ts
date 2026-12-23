import type { HandIn, JobCheck } from './types'

const MAX_SUMMARY_CHARS = 8000

const MAX_PROOF_CHARS = 2000

const MAX_FOLLOW_UPS = 20

const textOf = (raw: unknown, max: number) => (typeof raw === 'string' ? raw.trim().slice(0, max) : '')

const entriesOf = (raw: unknown) =>
  Array.isArray(raw)
    ? raw.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    : []

// Every "Done when" point needs an answer, met or not, so nothing is passed over in silence.
export const readHandInArgs = (
  args: Record<string, unknown>,
  doneWhen: ReadonlyArray<JobCheck>,
  at: number
): { handIn: HandIn } | { refusal: string } => {
  const summary = textOf(args.summary, MAX_SUMMARY_CHARS)
  if (summary === '') return { refusal: 'job_hand_in needs a summary: what you built, or why nothing changed.' }
  const answers = new Map(entriesOf(args.doneWhen).map((entry) => [Number(entry.number), entry]))
  const checks = doneWhen.map((check, index) => {
    const answer = answers.get(index + 1)
    return {
      id: check.id,
      number: index + 1,
      met: answer?.met === true,
      proof: textOf(answer?.proof, MAX_PROOF_CHARS)
    }
  })
  const missing = checks.filter((check) => check.proof === '')
  if (missing.length > 0) {
    const points = missing.map(({ number }) => `${number}. ${doneWhen[number - 1]?.text ?? ''}`).join('\n')
    return {
      refusal: `Not handed in yet. These "Done when" points have no answer with proof; send all points again with number, met and proof:\n${points}`
    }
  }
  const followUps = Array.isArray(args.followUps)
    ? args.followUps.map((entry) => textOf(entry, MAX_PROOF_CHARS)).filter((entry) => entry !== '')
    : []
  return {
    handIn: {
      at,
      summary,
      checks: checks.map(({ id, met, proof }) => ({ id, met, proof })),
      followUps: followUps.slice(0, MAX_FOLLOW_UPS)
    }
  }
}
