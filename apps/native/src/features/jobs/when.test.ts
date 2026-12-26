import type { JobWhenView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import { jobWhen, usualWhen } from './when'

const view: JobWhenView = {
  wave: 1,
  nextWave: 2,
  waves: [{ wave: 1, jobs: 3, ahead: 0, new: false }],
  wavesNeedMerge: false,
  after: [],
  startAt: null,
  evening: 10,
  morning: 20,
  mayAsk: false,
  canRunOnAuto: false
}

describe('usualWhen', () => {
  it('opens on what the job has now', () => {
    expect(usualWhen(view, 99)).toEqual({ how: 'room', wave: 2, after: [], at: 99 })
    expect(usualWhen({ ...view, after: ['a'] }, 99).how).toBe('after')
    expect(usualWhen({ ...view, startAt: 50, after: ['a'] }, 99)).toMatchObject({ how: 'at', at: 50 })
    expect(usualWhen({ ...view, nextWave: null }, 99).wave).toBe(1)
  })
})

describe('jobWhen', () => {
  const form = { wave: 2, after: ['a', 'b'], at: 7 }

  it('sends only what the choice is about', () => {
    expect(jobWhen({ ...form, how: 'room' })).toEqual({ type: 'room' })
    expect(jobWhen({ ...form, how: 'wave' })).toEqual({ type: 'wave', wave: 2 })
    expect(jobWhen({ ...form, how: 'after' })).toEqual({ type: 'after', jobIds: ['a', 'b'] })
    expect(jobWhen({ ...form, how: 'at' })).toEqual({ type: 'at', at: 7 })
  })

  it('is not ready without a job to wait for', () => {
    expect(jobWhen({ ...form, how: 'after', after: [] })).toBeNull()
  })
})
