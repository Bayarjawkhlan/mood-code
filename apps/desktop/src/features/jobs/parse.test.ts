import { describe, expect, it, vi } from 'vitest'
import { P1, T0, aHandIn, aJob, aRequest, aReview, ended, queued, running } from './fixtures'
import {
  markInterrupted,
  parseBreakdown,
  parseChecksAtOnce,
  parseFactoryLimits,
  parseJobs,
  parseProjectChecks,
  parseRecipes,
  parseReviews,
  parseTeamProjects
} from './parse'

vi.mock('@/lib/i18n', () => ({
  activateLanguage: () => {},
  translate: (text: unknown) => text
}))

const known = { projectIds: new Set<string>([P1]) }

const parse = (raw: unknown) => parseJobs(raw, known, T0)

describe('parseJobs', () => {
  it('never reads a job of someone else as one of the user', () => {
    const [job] = parse([{ ...aJob('a'), request: 'broken' }])
    expect(job?.request).toMatchObject({ access: 'supervised' })
    expect(parse([{ ...aJob('a'), request: aRequest({ access: 'autoEdits' }) }])[0]?.request).toEqual(
      aRequest({ access: 'autoEdits' })
    )
    expect(parse([aJob('a')])[0]?.request).toBeNull()
  })

  it('reads back what it saved', () => {
    const jobs = [
      queued('a', 1, {
        recipe: 'auto',
        kind: 'research',
        kindBy: 'user',
        wantsReview: false,
        doneWhen: [{ id: 'c', text: 'It works' }],
        quote: {
          label: 'issue #4',
          url: 'https://github.com/a/b/issues/4',
          text: 'It fails'
        },
        source: {
          kind: 'issue',
          number: 4,
          url: 'https://github.com/a/b/issues/4'
        },
        files: [{ path: '/p/a.ts', name: 'a.ts', isDir: false, size: 3 }],
        limits: { minutes: 180, tokens: null, costUsd: null },
        timeline: [{ at: T0, kind: 'created', text: null }]
      }),
      running('b', {
        wave: 2,
        after: ['a'],
        without: ['a'],
        handIn: aHandIn(),
        isReadOnly: true,
        report: { at: T0, chars: 12 },
        move: { at: T0, why: 'A route is missing', findings: 'See auth.ts' },
        risk: { commit: 'c1', found: [{ rule: 'ci', path: '.github/x.yml', count: 1 }] },
        work: { base: 'main', branch: 'job/b', path: '/wt/b' },
        facts: {
          added: 1,
          removed: 2,
          files: 3,
          tokens: null,
          costUsd: 0.5,
          workedMs: 9
        }
      })
    ]
    expect(parse(JSON.parse(JSON.stringify(jobs)))).toEqual(jobs)
  })

  it('reads a Linear issue back, and keeps the job when its source is one it cannot trust or does not know', () => {
    const task = { kind: 'task', tracker: 'linear', key: 'ENG-12', url: 'https://linear.app/acme/issue/ENG-12/fix-it' }
    const sourceOf = (source: unknown) => {
      const [job] = parse([{ ...aJob('a'), source }])
      expect(job?.title).toBe(aJob('a').title)
      return job?.source
    }
    expect(sourceOf(task)).toEqual(task)
    expect(sourceOf({ ...task, id: 'u12' })).toEqual({ ...task, id: 'u12' })
    expect(sourceOf({ ...task, id: 12 })).toEqual(task)
    for (const wrong of [
      { ...task, tracker: 'jira' },
      { ...task, kind: 'message' },
      { ...task, key: 'ENG-13' },
      { ...task, key: '$(id)-1', url: 'https://linear.app/acme/issue/$(id)-1' },
      { ...task, url: 'https://linear.app.evil.dev/acme/issue/ENG-12' },
      { ...task, url: 'https://evil.dev/ENG-12' },
      { ...task, url: undefined }
    ]) {
      expect(sourceOf(wrong)).toBeNull()
    }
  })

  it('forgets the project of a team when the project is gone', () => {
    expect(parseTeamProjects({ t1: P1, t2: 'gone', t3: 4 }, known)).toEqual({ t1: P1 })
    expect(parseTeamProjects(undefined, known)).toEqual({})
  })

  it('keeps jobs from before the kinds on the way they were on', () => {
    const {
      kind: _kind,
      kindBy: _by,
      wantsReview: _review,
      isReadOnly: _reads,
      move: _move,
      report: _report,
      ...old
    } = queued('a', 1, { recipe: 'standard' })
    const [job] = parse([old])
    expect(job).toEqual(queued('a', 1, { recipe: 'standard' }))
    expect(parse([{ ...old, recipe: 'factory' }])[0]?.recipe).toBe('factory')
    // One without any recipe was made before Auto, too.
    expect(parse([{ ...old, recipe: undefined }])[0]?.recipe).toBe('standard')
  })

  it('remembers an objection that was saved before it had a field of its own', () => {
    const { hadObjection: _had, ...old } = running('a', { handIn: aHandIn() })
    expect(parse([old])[0]?.hadObjection).toBe(false)
    expect(parse([{ ...old, review: aReview('changes') }])[0]?.hadObjection).toBe(true)
    expect(parse([{ ...old, tries: { reviewFixes: 1 } }])[0]?.hadObjection).toBe(true)
    expect(parse([{ ...old, hadObjection: true }])[0]?.hadObjection).toBe(true)
  })

  it('takes nothing for a report, a move or a kind that is none', () => {
    const [job] = parse([{ ...aJob('a'), kind: 'huge', kindBy: 'me', report: 'x', move: 'x', isReadOnly: 'yes' }])
    expect(job).toMatchObject({ kind: 'code', kindBy: 'guess', report: null, move: null, isReadOnly: false })
    expect(parseReviews({ [P1]: false, gone: true, x: 'on' }, known)).toEqual({ [P1]: false })
  })

  it('drops what is no job and repairs the rest', () => {
    const [job, ...rest] = parse([
      null,
      'x',
      { id: 'no-title' },
      {
        id: 'a',
        title: 'A',
        wave: -2,
        phase: { kind: 'flying' },
        projectId: 'gone',
        doneWhen: [{ id: 'c' }, 4],
        order: 'first',
        timeline: [{ kind: 'nonsense' }, { kind: 'created' }],
        interruptions: Number.NaN
      }
    ])
    expect(rest).toEqual([])
    expect(job).toMatchObject({
      phase: { kind: 'pending', at: T0 },
      projectId: null,
      wave: null,
      doneWhen: [],
      order: 0,
      interruptions: 0,
      timeline: [{ at: 0, kind: 'created', text: null }]
    })
    expect(parse('nonsense')).toEqual([])
  })

  it('leaves no job in no group, on another job’s thread or behind one that is gone', () => {
    const jobs = parse([
      { ...queued('a', null), startAt: null },
      running('b', { threadId: 'same' }),
      running('c', { threadId: 'same', after: ['b', 'gone', 'c'] }),
      aJob('a', { title: 'Twice' })
    ])
    expect(jobs.map((job) => job.id)).toEqual(['a', 'b', 'c'])
    expect(jobs[0]?.wave).toBe(1)
    expect(jobs[2]).toMatchObject({
      threadId: null,
      phase: { kind: 'pending' },
      after: ['b']
    })
  })

  it('opens a circle that was saved', () => {
    const jobs = parse([queued('a', 1, { after: ['b'] }), queued('b', 1, { after: ['a'] })])
    expect(jobs.map((job) => job.after)).toEqual([[], []])
  })

  it('keeps the limits in range', () => {
    expect(parseFactoryLimits({ total: 99, perProject: 0 })).toEqual({
      total: 10,
      perProject: 1
    })
    expect(parseFactoryLimits({ total: 'many' })).toEqual({
      total: 3,
      perProject: 2
    })
  })
})

describe('markInterrupted', () => {
  const now = T0 + 500

  it('pauses what was working and counts it', () => {
    const jobs = [running('a'), running('b'), queued('c')]
    const marked = markInterrupted(jobs, new Set(['a']), [ended('a', 'stopped'), ended('b', 'stopped')], now)
    expect(marked[0]).toMatchObject({
      phase: { kind: 'paused', at: now, why: 'interrupted' },
      interruptions: 1
    })
    expect(marked[0]?.timeline.at(-1)?.kind).toBe('interrupted')
    expect(marked.slice(1)).toEqual(jobs.slice(1))
  })

  it('also finds one whose thread was still being made, and leaves handed-in work alone', () => {
    const starting = running('a', { threadId: null })
    expect(markInterrupted([starting], new Set(), [], now)[0]?.phase).toMatchObject({ why: 'interrupted' })
    const handed = running('b', { handIn: aHandIn() })
    expect(markInterrupted([handed], new Set(['b']), [ended('b', 'stopped')], now)[0]).toMatchObject({
      phase: { kind: 'running' },
      interruptions: 0
    })
  })
})

describe('what the user set up', () => {
  it('keeps recipes in stage order, always with a build, and never lets one pose as a built-in', () => {
    const own = { id: 'r1', name: 'Mine', stages: ['fix', 'review', 'deploy', 'plan'], planAsks: true, reviewer: 7 }
    const read = parseRecipes([own, { ...own, name: 'Twice' }, { ...own, id: 'standard' }, { id: 'r2' }])
    expect(read).toEqual([
      {
        id: 'r1',
        name: 'Mine',
        stages: ['plan', 'build', 'review', 'fix'],
        planAsks: true,
        splits: false,
        instructions: '',
        reviewer: null
      }
    ])
  })

  it('keeps a check command only for a project that is there, with a time limit in range', () => {
    const raw = {
      [P1]: { command: 'pnpm test', minutes: 9999, confirmedAt: 5 },
      gone: { command: 'rm -rf .', minutes: 1, confirmedAt: 5 }
    }
    expect(parseProjectChecks(raw, known)).toEqual({ [P1]: { command: 'pnpm test', minutes: 120, confirmedAt: 5 } })
    expect(parseProjectChecks({ [P1]: { command: '  ' } }, known)).toEqual({})
  })

  it('never reads zero checks at once, which would hold every job for good', () => {
    expect(parseChecksAtOnce(0)).toBe(1)
    expect(parseChecksAtOnce('x')).toBe(2)
  })

  it('says that a planner was cut off by a quit, and keeps a finished draft', () => {
    const waiting = { at: 1, projectId: P1, goal: 'Better login', threadId: 't', problem: null, note: '', jobs: null }
    expect(parseBreakdown(waiting, known)).toMatchObject({ goal: 'Better login', problem: '', jobs: null })
    const job = { id: 'a', isTicked: false, title: 'Form', description: '', doneWhen: ['Seen'], wave: 2, files: [] }
    expect(parseBreakdown({ ...waiting, jobs: [job] }, known)).toMatchObject({ problem: null, jobs: [job] })
    expect(parseBreakdown({ ...waiting, projectId: 'gone' }, known)).toBeNull()
  })
})
