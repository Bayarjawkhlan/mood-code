import { describe, expect, it } from 'vitest'
import type { QuestionPrompt } from '@/lib/ipc'
import {
  answerOf,
  answersOf,
  canMoveOn,
  currentEntry,
  goTo,
  isComplete,
  pickOption,
  questionsSummary,
  setOwnText,
  startDraft
} from './questions'

const option = (label: string) => ({ label, description: `${label} description` })

const QUESTIONS: Array<QuestionPrompt> = [
  { question: 'Which color?', header: 'Color', options: [option('Red'), option('Blue')], multiSelect: false },
  {
    question: 'Which toppings?',
    header: 'Toppings',
    options: [option('Cheese'), option('Ham'), option('Olives')],
    multiSelect: true
  },
  { question: 'Which size?', header: 'Size', options: [option('Small'), option('Large')], multiSelect: false }
]

describe('pickOption', () => {
  it('selects a single-choice option and moves to the next question', () => {
    const draft = pickOption(startDraft(3), QUESTIONS, 1)
    expect(draft.index).toBe(1)
    expect(draft.entries[0]?.picked).toEqual([1])
  })

  it('toggles multi-select options in option order and stays on the question', () => {
    let draft = goTo(startDraft(3), 1)
    draft = pickOption(draft, QUESTIONS, 2)
    draft = pickOption(draft, QUESTIONS, 0)
    expect(draft.index).toBe(1)
    expect(currentEntry(draft).picked).toEqual([0, 2])
    draft = pickOption(draft, QUESTIONS, 2)
    expect(currentEntry(draft).picked).toEqual([0])
  })

  it('stays on the last question so Submit is a separate step', () => {
    const draft = pickOption(goTo(startDraft(3), 2), QUESTIONS, 0)
    expect(draft.index).toBe(2)
    expect(currentEntry(draft).picked).toEqual([0])
  })

  it('ignores options that do not exist', () => {
    const draft = startDraft(3)
    expect(pickOption(draft, QUESTIONS, 5)).toBe(draft)
    expect(pickOption(draft, QUESTIONS, -1)).toBe(draft)
  })
})

describe('changing an earlier answer', () => {
  it('keeps the earlier selection and own text and leaves later answers alone', () => {
    let draft = pickOption(startDraft(3), QUESTIONS, 0)
    draft = setOwnText(draft, 'Cheese only')
    draft = pickOption(goTo(draft, 2), QUESTIONS, 1)
    draft = goTo(draft, 0)
    expect(currentEntry(draft).picked).toEqual([0])
    draft = pickOption(draft, QUESTIONS, 1)
    expect(draft.entries[0]?.picked).toEqual([1])
    expect(draft.entries[1]?.text).toBe('Cheese only')
    expect(draft.entries[2]?.picked).toEqual([1])
  })

  it('clamps navigation to the questions there are', () => {
    const draft = startDraft(3)
    expect(goTo(draft, -2).index).toBe(0)
    expect(goTo(draft, 9).index).toBe(2)
    expect(goTo(draft, 0)).toBe(draft)
  })
})

describe('answers', () => {
  it('prefers own text over the selection and joins multi-select labels', () => {
    expect(answerOf(QUESTIONS[0]!, { picked: [1], text: '  Green  ' })).toBe('Green')
    expect(answerOf(QUESTIONS[1]!, { picked: [0, 2], text: '' })).toBe('Cheese, Olives')
    expect(answerOf(QUESTIONS[1]!, { picked: [], text: '   ' })).toBeNull()
    expect(answerOf(QUESTIONS[0]!, undefined)).toBeNull()
  })

  it('is ready to submit only when every question has an answer', () => {
    let draft = pickOption(startDraft(3), QUESTIONS, 1)
    expect(isComplete(draft, QUESTIONS)).toBe(false)
    expect(canMoveOn(draft, QUESTIONS)).toBe(false)
    draft = pickOption(draft, QUESTIONS, 1)
    expect(canMoveOn(draft, QUESTIONS)).toBe(true)
    draft = setOwnText(goTo(draft, 2), 'Medium')
    expect(answersOf(draft, QUESTIONS)).toEqual(['Blue', 'Ham', 'Medium'])
    expect(isComplete(draft, QUESTIONS)).toBe(true)
  })

  it('summarizes answered and unanswered questions', () => {
    const asked = QUESTIONS.slice(0, 2)
    expect(questionsSummary(asked, ['Blue', 'Cheese, Ham'])).toBe('Color: Blue\nToppings: Cheese, Ham')
    expect(questionsSummary(asked, null)).toBe('Questions not answered: Color, Toppings')
    expect(questionsSummary([{ header: '', question: 'Why?' }], ['Because'])).toBe('Why?: Because')
  })
})
