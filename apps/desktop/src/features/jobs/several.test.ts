import { describe, expect, it } from 'vitest'
import { boardOf, openWave } from './engine'
import { P1, P2, T0, aChange, aCheck, aHandIn, aJob, aRequest, aReview, aWorld, queued } from './fixtures'
import { recipeOf } from './recipes'
import { alsoMoved, atOnce, canRunOnAuto, planSeveral, stoppersOf, waveCount, worldWith } from './several'
import type { HowSeveral, SeveralWorld } from './several'
import type { Job, LandMode } from './types'

const SIDE_BY_SIDE: HowSeveral = {
  waveSize: null,
  startAt: null,
  putsOwnersLast: false,
  passes: new Set(),
  runsOnAuto: false,
  collects: new Set(),
  unpauses: false
}

const IN_WAVES = { ...SIDE_BY_SIDE, waveSize: 2 }

type Setup = Partial<SeveralWorld> & { mode?: LandMode; command?: string | null }

const world = ({ mode = 'ask', command = 'pnpm test', ...patch }: Setup = {}): SeveralWorld => {
  const jobs = patch.jobs ?? []
  const { views } = boardOf(aWorld({ jobs }))
  return {
    isPaused: false,
    limits: { total: 3, perProject: 2 },
    jobs,
    views,
    sharedProjects: new Set(),
    rulesOf: (job) => ({ mode, recipe: recipeOf(job, []), command }),
    accessOf: () => 'auto',
    readsOnly: () => false,
    openWaveOf: (projectId) => openWave(projectId, jobs, views),
    ...patch
  }
}

const some = (count: number, patch: Partial<Job> = {}) =>
  Array.from({ length: count }, (_, index) =>
    aJob(`${patch.projectId ?? P1}-${index}`, { recipe: 'standard', ...patch })
  )

const wavesOf = (jobs: ReadonlyArray<Job>, how: HowSeveral, setup: Setup = {}) =>
  planSeveral(jobs, how, world(setup)).map(({ job, plan }) => [job.id, plan.wave])

const kinds = (jobs: ReadonlyArray<Job>, how: HowSeveral, setup: Setup = {}) => {
  const now = world(setup)
  return stoppersOf(planSeveral(jobs, how, now), how, now).map((stopper) => stopper.kind)
}

describe('starting several jobs', () => {
  it('takes what the sheet offers into account, and counts the other jobs it moves', () => {
    const passed = {
      recipe: 'standard',
      phase: { kind: 'handedIn', at: T0 },
      work: { branch: 'job/x', base: 'main', path: null },
      handIn: aHandIn(),
      change: aChange(),
      check: aCheck(),
      review: aReview('pass')
    } as const
    const others = [aJob('done', passed), aJob('other', { ...passed, projectId: P2 }), queued('waits', 1)]
    const now = world({ jobs: [...some(4), ...others], isPaused: true })
    const planned = planSeveral(some(4), IN_WAVES, now)
    const how = { collects: new Set([P1]), unpauses: true }
    expect(stoppersOf(planned, IN_WAVES, now).map(({ kind }) => kind)).toEqual(['paused', 'wavesWait'])
    expect(stoppersOf(planned, IN_WAVES, worldWith(how, now))).toEqual([])
    expect(alsoMoved(planned, IN_WAVES, now)).toEqual({ collected: 0, started: 0 })
    expect(alsoMoved(planned, how, now)).toEqual({ collected: 1, started: 1 })
  })

  it('never puts a job on Auto whose text someone else wrote, and names it', () => {
    const jobs = [...some(2), aJob('theirs', { recipe: 'standard', textBy: 'lena' })]
    expect(jobs.map(canRunOnAuto)).toEqual([true, true, false])
    const setup = { accessOf: () => 'autoEdits' as const }
    expect(kinds(jobs, SIDE_BY_SIDE, setup)).toEqual(['asksBefore', 'othersText'])
    expect(kinds(jobs, { ...SIDE_BY_SIDE, runsOnAuto: true }, setup)).toEqual(['othersText'])
  })

  it('puts them all into the open wave, or plans them for a time without one', () => {
    const open = [queued('x', 3)]
    expect(new Set(wavesOf(some(10), SIDE_BY_SIDE, { jobs: open }).map(([, wave]) => wave))).toEqual(new Set([3]))
    const [first] = planSeveral(some(10), { ...SIDE_BY_SIDE, startAt: T0 }, world())
    expect(first?.plan).toEqual({ wave: null, after: [], startAt: T0 })
  })

  it('counts waves for each project on its own', () => {
    const jobs = [...some(3), ...some(3, { projectId: P2 })]
    const how = { ...IN_WAVES, startAt: T0 }
    const planned = planSeveral(jobs, how, world())
    expect(planned.map(({ plan }) => plan.wave)).toEqual([1, 1, 2, 1, 1, 2])
    expect(planned.every(({ plan }) => plan.startAt === T0)).toBe(true)
    expect(waveCount(planned)).toBe(2)
    expect(atOnce(planned, world())).toBe(3)
    expect(atOnce(planned, world({ sharedProjects: new Set([P1, P2]) }))).toBe(2)
  })

  it('puts what only the owner merges last when asked to', () => {
    const jobs = [aJob('quick'), ...some(3)]
    expect(wavesOf(jobs, IN_WAVES)[0]).toEqual(['quick', 1])
    expect(wavesOf(jobs, { ...IN_WAVES, putsOwnersLast: true })).toEqual([
      ['p1-0', 1],
      ['p1-1', 1],
      ['p1-2', 2],
      ['quick', 3]
    ])
  })
})

describe('what would stop the night', () => {
  it('is nothing when all is set', () => {
    expect(kinds(some(10), SIDE_BY_SIDE)).toEqual([])
    expect(kinds(some(10), IN_WAVES, { mode: 'collect' })).toEqual([])
  })

  it('does not warn that an agent may ask that can only read', () => {
    const setup = { accessOf: () => 'supervised' as const }
    expect(kinds(some(1), SIDE_BY_SIDE, setup)).toContain('asksBefore')
    expect(kinds(some(1), SIDE_BY_SIDE, { ...setup, readsOnly: () => true })).not.toContain('asksBefore')
  })

  it('names a paused factory, a missing check and an agent that asks before commands', () => {
    const setup = { isPaused: true, command: null, accessOf: () => 'autoEdits' as const }
    expect(kinds(some(2), SIDE_BY_SIDE, setup)).toEqual(['paused', 'asksBefore', 'noCheck'])
    expect(kinds(some(2), { ...SIDE_BY_SIDE, runsOnAuto: true }, setup)).toEqual(['paused', 'noCheck'])
    const theirs = some(2, { request: aRequest() })
    expect(kinds(theirs, { ...SIDE_BY_SIDE, runsOnAuto: true }, setup)).toEqual(['paused', 'asksBefore', 'noCheck'])
    expect(kinds([aJob('quick')], SIDE_BY_SIDE, { command: null })).toEqual([])
  })

  it('names the wave that waits for a merge', () => {
    const now = world()
    expect(stoppersOf(planSeveral(some(4), IN_WAVES, now), IN_WAVES, now)).toEqual([
      { kind: 'wavesWait', projectId: P1, mode: 'ask', wave: 2 }
    ])
    expect(kinds(some(2), IN_WAVES)).toEqual([])
    expect(kinds(some(4), IN_WAVES, { mode: 'lowRisk' })).toEqual(['wavesWait'])
  })

  it('names jobs a rule never merges, unless they are in the last wave', () => {
    const jobs = [...some(3), aJob('theirs', { recipe: 'standard', textBy: 'mallory' })]
    expect(kinds(jobs, IN_WAVES, { mode: 'collect' })).toEqual([])
    const early = jobs.toReversed()
    expect(kinds(early, IN_WAVES, { mode: 'collect' })).toEqual(['ownersInTheWay'])
    expect(kinds(early, { ...IN_WAVES, putsOwnersLast: true }, { mode: 'collect' })).toEqual([])
  })

  it('names an open job of an earlier day that the second wave would wait for', () => {
    const old = aJob('old', { wave: 1, phase: { kind: 'stopped', at: T0 } })
    const setup = { mode: 'collect' as const, jobs: [old] }
    expect(kinds(some(4), IN_WAVES, setup)).toEqual(['open'])
    expect(kinds(some(4), { ...IN_WAVES, passes: new Set(['old']) }, setup)).toEqual([])
    expect(kinds(some(4), SIDE_BY_SIDE, setup)).toEqual([])
  })
})
