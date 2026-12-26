import { describe, expect, it } from 'vitest'
import type { JobWhen } from '@mood-code/protocol'
import { jobEditProblem, jobInputProblem, whenProblem } from './job-input'

const NOW = 1_800_000_000_000

const YEAR = 365 * 24 * 60 * 60 * 1000

describe('a new job', () => {
  it('takes what the desktop takes', () => {
    expect(jobInputProblem({ title: 'Fix it' }, [])).toBeNull()
    const image = { name: 'a.png', mediaType: 'image/png', dataBase64: 'AAAA' }
    expect(jobInputProblem({ title: 'Fix it', recipe: 'factory', kind: 'small', images: [image] }, [])).toBeNull()
  })

  it.each([
    ['no title', { title: '\n ' }],
    ['a long title', { title: 'x'.repeat(161) }],
    ['a long text', { title: 'a', description: 'x'.repeat(20_001) }],
    ['an unknown recipe', { title: 'a', recipe: '../recipes' }],
    ['an unknown kind', { title: 'a', kind: 'deploy' as 'code' }],
    ['too many points', { title: 'a', doneWhen: Array.from({ length: 51 }, () => 'x') }],
    ['an empty point', { title: 'a', doneWhen: [' '] }],
    ['a file that is no image', { title: 'a', images: [{ name: 'a', mediaType: 'text/html', dataBase64: 'AAAA' }] }]
  ])('refuses %s', (_name, input) => {
    expect(jobInputProblem(input, [])).toEqual(expect.any(String))
  })
})

describe('an edit', () => {
  const job = { doneWhen: [{ id: 'd1', text: 'Works' }] }

  it('refuses nothing, points that are gone or named twice, and two choices at once', () => {
    const problem = (edit: Parameters<typeof jobEditProblem>[0]) => jobEditProblem(edit, { job, own: [] })
    expect(problem({ points: [{ id: 'd1', text: 'Works' }, { text: 'New' }] })).toBeNull()
    expect(problem({})).not.toBeNull()
    expect(problem({ points: [{ id: 'd9', text: 'a' }] })).not.toBeNull()
    expect(
      problem({
        points: [
          { id: 'd1', text: 'a' },
          { id: 'd1', text: 'b' }
        ]
      })
    ).not.toBeNull()
    expect(problem({ usualChoice: true, choice: { providerId: 'a', model: null, effort: null } })).not.toBeNull()
  })
})

describe('when a job starts', () => {
  const facts = { jobId: 'a', now: NOW, waves: [1, 2], open: new Set(['a', 'b']) }

  it.each<[JobWhen, boolean]>([
    [{ type: 'room' }, true],
    [{ type: 'wave', wave: 2 }, true],
    [{ type: 'wave', wave: 3 }, false],
    [{ type: 'wave', wave: 1.5 }, false],
    [{ type: 'after', jobIds: ['b'] }, true],
    [{ type: 'after', jobIds: ['a'] }, false],
    [{ type: 'after', jobIds: ['b', 'b'] }, false],
    [{ type: 'after', jobIds: ['finished'] }, false],
    [{ type: 'at', at: NOW + YEAR }, true],
    [{ type: 'at', at: NOW + YEAR + 1 }, false],
    [{ type: 'at', at: NOW - 60_000 }, true],
    [{ type: 'at', at: NOW - 60 * 60_000 }, false],
    [{ type: 'at', at: Number.POSITIVE_INFINITY }, false]
  ])('%j is allowed: %s', (when, isAllowed) => {
    expect(whenProblem(when, facts) === null).toBe(isAllowed)
  })
})
