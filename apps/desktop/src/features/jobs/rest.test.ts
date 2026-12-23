import { describe, expect, it } from 'vitest'
import { boardOf } from './engine'
import { HOUR, T0, aWorld, atWork, ended, queued, running } from './fixtures'
import { areJobsGoing } from './rest'

const isGoing = (patch: Parameters<typeof aWorld>[0]) => {
  const world = aWorld({ now: T0 + 20_000, ...patch })
  return areJobsGoing({ views: boardOf(world).views, isPaused: world.isPaused }, world.now)
}

describe('areJobsGoing', () => {
  it('holds while an agent works, also behind a paused factory', () => {
    expect(isGoing({ jobs: [running('a')], threads: [atWork('a')], isPaused: true })).toBe(true)
  })

  it('holds for a job planned within twelve hours and not for a later one', () => {
    const at = (hours: number) => queued('a', null, { startAt: T0 + 20_000 + hours * HOUR })
    expect(isGoing({ jobs: [at(11)] })).toBe(true)
    expect(isGoing({ jobs: [at(13)] })).toBe(false)
  })

  it('holds through a usage limit that ends within twelve hours', () => {
    const limited = ended('a', 'failed', { limit: { hitAt: T0 + 10, resetsAt: T0 + 5 * HOUR, resumeAt: null } })
    expect(isGoing({ jobs: [running('a'), queued('b', 2)], threads: [limited] })).toBe(true)
  })

  it('lets go when everything left waits for the user', () => {
    const jobs = [running('a'), queued('b', 2)]
    expect(isGoing({ jobs, threads: [ended('a', 'failed')] })).toBe(false)
    expect(isGoing({ jobs: [queued('a')], isPaused: true })).toBe(false)
    expect(isGoing({ jobs: [] })).toBe(false)
  })
})
