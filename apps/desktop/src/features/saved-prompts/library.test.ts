import { describe, expect, it } from 'vitest'
import { fillPlaceholders, hasPlaceholders, moveSavedPrompt, parseSavedPrompts, savedPromptsFor } from './library'
import type { SavedPrompt } from './types'

const prompt = (id: string, patch: Partial<SavedPrompt> = {}): SavedPrompt => ({
  id,
  name: id,
  kind: 'prompt',
  projectId: null,
  text: id,
  ...patch
})

describe('fillPlaceholders', () => {
  it('fills the selection and the file', () => {
    const text = 'Explain {{selection}} in {{file}}.'
    expect(fillPlaceholders(text, { selection: 'const a = 1', file: 'src/a.ts' })).toBe(
      'Explain const a = 1 in src/a.ts.'
    )
  })

  it('fills every occurrence and tolerates spaces inside the braces', () => {
    expect(fillPlaceholders('{{ file }} and {{file}}', { selection: null, file: 'a.ts' })).toBe('a.ts and a.ts')
  })

  it('keeps a placeholder that has no value', () => {
    expect(fillPlaceholders('Review {{file}}: {{selection}}', { selection: null, file: 'a.ts' })).toBe(
      'Review a.ts: {{selection}}'
    )
  })

  it('leaves unknown placeholders and plain braces alone', () => {
    const text = 'Use {{branch}} and {selection}'
    expect(fillPlaceholders(text, { selection: 'x', file: 'y' })).toBe(text)
  })

  it('inserts values literally, even with replacement patterns in them', () => {
    expect(fillPlaceholders('{{selection}}', { selection: '$& $1 $$', file: null })).toBe('$& $1 $$')
  })
})

describe('hasPlaceholders', () => {
  it('finds a placeholder left after filling', () => {
    expect(hasPlaceholders('Review {{selection}}')).toBe(true)
    expect(hasPlaceholders('Review the diff')).toBe(false)
  })

  it('gives the same answer when called twice', () => {
    expect(hasPlaceholders('{{file}}')).toBe(true)
    expect(hasPlaceholders('{{file}}')).toBe(true)
  })
})

describe('savedPromptsFor', () => {
  it('keeps the global ones and the project’s own of the kind asked for', () => {
    const prompts = [
      prompt('global'),
      prompt('mine', { projectId: 'p1' }),
      prompt('other', { projectId: 'p2' }),
      prompt('command', { kind: 'command' })
    ]
    expect(savedPromptsFor(prompts, 'prompt', 'p1').map((item) => item.id)).toEqual(['global', 'mine'])
    expect(savedPromptsFor(prompts, 'prompt', null).map((item) => item.id)).toEqual(['global'])
    expect(savedPromptsFor(prompts, 'command', 'p1').map((item) => item.id)).toEqual(['command'])
  })
})

describe('moveSavedPrompt', () => {
  it('moves a prompt one place and stops at the ends', () => {
    const prompts = [prompt('a'), prompt('b'), prompt('c')]
    expect(moveSavedPrompt(prompts, 'b', -1).map((item) => item.id)).toEqual(['b', 'a', 'c'])
    expect(moveSavedPrompt(prompts, 'b', 1).map((item) => item.id)).toEqual(['a', 'c', 'b'])
    expect(moveSavedPrompt(prompts, 'a', -1).map((item) => item.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('parseSavedPrompts', () => {
  it('drops broken entries and defaults the kind and scope', () => {
    const parsed = parseSavedPrompts([{ id: 'a', name: 'A', text: 'x', kind: 'nope', projectId: 4 }, { id: 'b' }, 3])
    expect(parsed).toEqual([{ id: 'a', name: 'A', kind: 'prompt', projectId: null, text: 'x' }])
  })
})
