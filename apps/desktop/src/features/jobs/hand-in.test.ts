import { describe, expect, it } from 'vitest'
import { readJobArgs, readPlanArgs, readReviewArgs } from './hand-in'

const doneWhen = [
  { id: 'c1', text: 'Works' },
  { id: 'c2', text: 'Tested' }
]

const met = [
  { number: 1, met: true, proof: 'a.ts:3' },
  { number: 2, met: true, proof: 'a.test.ts' }
]

const serious = { severity: 'serious', file: 'a.ts', line: 3, text: 'Loses the last row' }

describe('a verdict', () => {
  it('counts what was found, not the word that was chosen', () => {
    const pass = { verdict: 'pass', summary: 'Fine', doneWhen: met }
    expect(readReviewArgs(pass, doneWhen)).toMatchObject({ verdict: 'pass', findings: [] })
    expect(readReviewArgs({ ...pass, findings: [serious] }, doneWhen)).toMatchObject({ verdict: 'changes' })
    const open = [met[0], { number: 2, met: false, proof: 'no test' }]
    expect(readReviewArgs({ ...pass, doneWhen: open }, doneWhen)).toMatchObject({ verdict: 'changes' })
    const minor = [{ ...serious, severity: 'minor' }]
    expect(readReviewArgs({ ...pass, findings: minor }, doneWhen)).toMatchObject({ verdict: 'pass' })
    expect(readReviewArgs({ ...pass, verdict: 'changes', findings: minor }, doneWhen)).toHaveProperty('refusal')
    // A severity nobody knows is not waved through.
    expect(readReviewArgs({ ...pass, findings: [{ text: 'Odd', severity: 'low' }] }, doneWhen)).toMatchObject({
      verdict: 'changes'
    })
  })

  it('is refused when a point is passed over or the word is missing', () => {
    expect(readReviewArgs({ verdict: 'pass', summary: 'Fine', doneWhen: [met[0]] }, doneWhen)).toMatchObject({
      refusal: expect.stringContaining('2. Tested') as string
    })
    expect(readReviewArgs({ summary: 'Fine', doneWhen: met }, doneWhen)).toHaveProperty('refusal')
    expect(readReviewArgs({ verdict: 'pass', doneWhen: met }, doneWhen)).toHaveProperty('refusal')
  })
})

describe('jobs told by an agent', () => {
  it('need a title and a description', () => {
    expect(readJobArgs({ title: ' Fix \n it ', description: 'All of it', files: ['./src/a.ts', 3] })).toEqual({
      title: 'Fix it',
      description: 'All of it',
      doneWhen: [],
      files: ['src/a.ts']
    })
    expect(readJobArgs({ title: 'Fix it' })).toHaveProperty('refusal')
    expect(readJobArgs({ description: 'x' })).toHaveProperty('refusal')
  })

  it('come from a planner with waves that start at 1 and leave none out', () => {
    let id = 0
    const newId = () => String((id += 1))
    const read = readPlanArgs(
      { jobs: [{ title: 'Late', wave: 7 }, { title: 'First', wave: 3 }, { title: '' }, { title: 'No wave' }] },
      newId
    )
    if ('refusal' in read) throw new Error(read.refusal)
    expect(read.jobs.map((job) => [job.title, job.wave, job.isTicked])).toEqual([
      ['No wave', 1, true],
      ['First', 2, true],
      ['Late', 3, true]
    ])
    expect(readPlanArgs({ jobs: [] }, newId)).toHaveProperty('refusal')
  })
})
