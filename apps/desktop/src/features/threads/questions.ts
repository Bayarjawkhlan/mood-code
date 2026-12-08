import type { AnsweredQuestion } from '@/features/workspace/types'
import type { QuestionPrompt } from '@/lib/ipc'
import type { QuestionEntry, QuestionsDraft } from './types'

const EMPTY_ENTRY: QuestionEntry = { picked: [], text: '' }

export const startDraft = (count: number): QuestionsDraft => ({
  index: 0,
  entries: Array.from({ length: count }, () => EMPTY_ENTRY)
})

const clampIndex = (draft: QuestionsDraft, index: number) =>
  Math.min(Math.max(index, 0), Math.max(draft.entries.length - 1, 0))

export const goTo = (draft: QuestionsDraft, index: number): QuestionsDraft => {
  const next = clampIndex(draft, index)
  return next === draft.index ? draft : { ...draft, index: next }
}

const withEntry = (draft: QuestionsDraft, entry: QuestionEntry): QuestionsDraft => ({
  ...draft,
  entries: draft.entries.map((current, index) => (index === draft.index ? entry : current))
})

export const currentEntry = (draft: QuestionsDraft) => draft.entries[draft.index] ?? EMPTY_ENTRY

export const isLast = (draft: QuestionsDraft) => draft.index >= draft.entries.length - 1

// A single-choice pick moves on to the next question; on the last one it stays, so Submit is a separate step.
export const pickOption = (
  draft: QuestionsDraft,
  questions: ReadonlyArray<QuestionPrompt>,
  option: number
): QuestionsDraft => {
  const question = questions[draft.index]
  if (!question || option < 0 || option >= question.options.length) return draft
  const entry = currentEntry(draft)
  if (question.multiSelect) {
    const picked = entry.picked.includes(option)
      ? entry.picked.filter((index) => index !== option)
      : [...entry.picked, option].sort((a, b) => a - b)
    return withEntry(draft, { ...entry, picked })
  }
  const picked = withEntry(draft, { ...entry, picked: [option] })
  return isLast(draft) ? picked : { ...picked, index: draft.index + 1 }
}

export const setOwnText = (draft: QuestionsDraft, text: string): QuestionsDraft =>
  withEntry(draft, { ...currentEntry(draft), text })

export const answerOf = (question: QuestionPrompt, entry: QuestionEntry | undefined): string | null => {
  if (!entry) return null
  const own = entry.text.trim()
  if (own) return own
  const labels = entry.picked.flatMap((index) => question.options[index]?.label ?? [])
  return labels.length > 0 ? labels.join(', ') : null
}

export const answersOf = (draft: QuestionsDraft, questions: ReadonlyArray<QuestionPrompt>) => {
  const answers = questions.map((question, index) => answerOf(question, draft.entries[index]))
  return answers.every((answer) => answer !== null) ? answers : null
}

export const isComplete = (draft: QuestionsDraft, questions: ReadonlyArray<QuestionPrompt>) =>
  answersOf(draft, questions) !== null

export const canMoveOn = (draft: QuestionsDraft, questions: ReadonlyArray<QuestionPrompt>) => {
  const question = questions[draft.index]
  return question !== undefined && answerOf(question, currentEntry(draft)) !== null
}

export const answeredQuestions = (questions: ReadonlyArray<QuestionPrompt>): Array<AnsweredQuestion> =>
  questions.map(({ header, question }) => ({ header, question }))

// Plain English: it goes into agent prompts and to the phone, which never get translated text.
export const questionsSummary = (questions: ReadonlyArray<AnsweredQuestion>, answers: ReadonlyArray<string> | null) => {
  const label = (question: AnsweredQuestion) => question.header || question.question
  if (answers === null) return `Questions not answered: ${questions.map(label).join(', ')}`
  return questions.map((question, index) => `${label(question)}: ${answers[index] ?? ''}`).join('\n')
}
