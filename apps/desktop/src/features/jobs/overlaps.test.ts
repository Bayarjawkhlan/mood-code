import { describe, expect, it } from 'vitest'
import { boardOf } from './engine'
import { P2, aJob, aWorld, atWork, queued, running } from './fixtures'
import { overlapsOf, pathsInText } from './overlaps'
import type { Job } from './types'

const overlaps = (jobs: Array<Job>, changed: Record<string, Array<string>> = {}) => {
  const threads = jobs.flatMap((job) => (job.phase.kind === 'running' ? [atWork(job.id)] : []))
  const { views } = boardOf(aWorld({ jobs, threads }))
  const found = overlapsOf({ jobs, views, changed: new Map(Object.entries(changed)) })
  return Object.fromEntries(
    [...found].map(([id, list]) => [id, list.map(({ file, others }) => `${file}: ${others.map((o) => o.id).join()}`)])
  )
}

describe('overlaps', () => {
  it('finds file names in what a job says', () => {
    expect(
      pathsInText('Change src/lib/persist.ts and `rail.tsx`, see https://x.dev/a/b.ts, e.g. Node.js or index.ts, v1.2.')
    ).toEqual(['src/lib/persist.ts', 'rail.tsx'])
  })

  it('warns two jobs that name the same file, and a pending one about them', () => {
    const jobs = [
      queued('a', 1, { description: 'Edit src/lib/persist.ts' }),
      queued('b', 2, { touches: ['src/lib/persist.ts', 'src/b.ts'] }),
      aJob('c', { title: 'Fix persist.ts' }),
      queued('d', 1, { projectId: P2, touches: ['src/lib/persist.ts'] }),
      queued('e', 1, { touches: ['src/other.ts'] })
    ]
    expect(overlaps(jobs)).toEqual({
      a: ['src/lib/persist.ts: b'],
      b: ['src/lib/persist.ts: a'],
      c: ['persist.ts: a,b']
    })
  })

  it('goes by what a job has really changed once there is something', () => {
    const jobs = [
      running('a', { touches: ['src/plan.ts'] }),
      queued('b', 1, { touches: ['src/plan.ts', 'src/real.ts'] })
    ]
    expect(overlaps(jobs)).toEqual({ a: ['src/plan.ts: b'], b: ['src/plan.ts: a'] })
    expect(overlaps(jobs, { a: ['src/real.ts', 'pnpm-lock.yaml'] })).toEqual({
      a: ['src/real.ts: b'],
      b: ['src/real.ts: a']
    })
  })
})
