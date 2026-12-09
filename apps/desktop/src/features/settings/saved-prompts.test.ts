import { describe, expect, it } from 'vitest'
import { parseLegacySavedPrompts, savedPromptsMarkdown, unreadableSavedPrompts } from './saved-prompts'

const LABELS = {
  title: 'Saved prompts',
  intro: 'Exported.',
  prompt: 'Prompt',
  command: 'Terminal command',
  kind: 'Kind',
  scope: 'Scope',
  allProjects: 'All projects',
  unknownProject: 'A removed project',
  unreadable: 'Unreadable entries'
}

describe('parseLegacySavedPrompts', () => {
  it('keeps readable prompts and drops the rest', () => {
    const parsed = parseLegacySavedPrompts([
      { id: 'a', name: 'Review', kind: 'prompt', projectId: null, text: 'Review {{file}}' },
      { id: 'b', name: 'Build', kind: 'command', projectId: 'p1', text: 'pnpm build' },
      { id: 'c', name: 3, text: 'x' },
      null
    ])
    expect(parsed).toEqual([
      { name: 'Review', kind: 'prompt', projectId: null, text: 'Review {{file}}' },
      { name: 'Build', kind: 'command', projectId: 'p1', text: 'pnpm build' }
    ])
  })

  it('reads anything that is not a list as no prompts', () => {
    expect(parseLegacySavedPrompts(undefined)).toEqual([])
    expect(parseLegacySavedPrompts({ name: 'x' })).toEqual([])
  })
})

describe('unreadableSavedPrompts', () => {
  it('keeps every entry that is not a readable prompt, so none is lost', () => {
    const odd = { id: 'c', name: 3, text: 'x' }
    expect(unreadableSavedPrompts([{ name: 'Review', text: 'Review this' }, odd, null, 'loose'])).toEqual([
      odd,
      'loose'
    ])
    expect(unreadableSavedPrompts({ name: 'x' })).toEqual([{ name: 'x' }])
    expect(unreadableSavedPrompts(undefined)).toEqual([])
  })
})

describe('savedPromptsMarkdown', () => {
  it('writes unreadable entries as raw JSON after the prompts', () => {
    const markdown = savedPromptsMarkdown(
      [{ name: 'Review', kind: 'prompt', projectId: null, text: 'Review this' }],
      () => null,
      LABELS,
      [{ name: 3 }]
    )
    expect(markdown).toContain(
      '```text\nReview this\n```\n\n## Unreadable entries\n\n```json\n{\n  "name": 3\n}\n```\n'
    )
  })

  it('writes the name, kind, scope and text of each prompt', () => {
    const markdown = savedPromptsMarkdown(
      [
        { name: 'Review', kind: 'prompt', projectId: null, text: 'Review this' },
        { name: 'Build', kind: 'command', projectId: 'p1', text: 'pnpm build' },
        { name: 'Old', kind: 'prompt', projectId: 'gone', text: 'x' }
      ],
      (id) => (id === 'p1' ? 'Mood Code' : null),
      LABELS
    )
    expect(markdown).toBe(
      [
        '# Saved prompts',
        '',
        'Exported.',
        '',
        '## Review\n\n- Kind: Prompt\n- Scope: All projects\n\n```text\nReview this\n```',
        '',
        '## Build\n\n- Kind: Terminal command\n- Scope: Mood Code\n\n```text\npnpm build\n```',
        '',
        '## Old\n\n- Kind: Prompt\n- Scope: A removed project\n\n```text\nx\n```',
        ''
      ].join('\n')
    )
  })

  it('fences a prompt that holds a code block with a longer fence', () => {
    const markdown = savedPromptsMarkdown(
      [{ name: 'Code', kind: 'prompt', projectId: null, text: 'Fix:\n```ts\nconst a = 1\n```' }],
      () => null,
      LABELS
    )
    expect(markdown).toContain('````text\nFix:\n```ts\nconst a = 1\n```\n````')
  })
})
