import '@/lib/test-page'
import { expect, it } from 'vitest'
import { withOffer } from './suggestion-menu'

const menu = (prompts: Array<string>, selected: number) => ({ id: 'm', prompts, selected, isThinking: true })
const after = (prompts: Array<string>, selected: number, next: Array<string>) => {
  const { prompts: shown, selected: at } = withOffer(menu(prompts, selected), { prompts: next, isThinking: false })
  return { shown, marked: shown[at] }
}

it('marks the first prompt when it opens', () => {
  expect(withOffer(null, { prompts: ['a', 'b'], isThinking: false })).toMatchObject({ selected: 0 })
  expect(after([], 0, ['guess'])).toEqual({ shown: ['guess'], marked: 'guess' })
})

it('keeps the marked prompt marked when a guess comes in above it', () => {
  expect(after(['a', 'b'], 1, ['guess', 'a', 'b'])).toEqual({ shown: ['guess', 'a', 'b'], marked: 'b' })
  expect(after(['Commit it.', 'b'], 0, ['commit it', 'b'])).toEqual({ shown: ['commit it', 'b'], marked: 'commit it' })
})

it('keeps it in the menu when the guess pushes it off the end', () => {
  const texts = ['a', 'b', 'c', 'd', 'e']
  expect(after(texts, 4, ['guess', 'a', 'b', 'c', 'd'])).toEqual({ shown: ['guess', 'a', 'b', 'c', 'e'], marked: 'e' })
})
