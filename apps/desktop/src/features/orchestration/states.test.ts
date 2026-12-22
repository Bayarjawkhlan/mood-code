import { describe, expect, it } from 'vitest'
import { T0, aPrompt, aQuestion, aReply, aSub, aThread, link, waitingSub } from './fixtures'
import { dependencyState, needKey, needsAnswer, stateText, threadLine, workerState } from './states'
import type { OpenRequests } from './states'

const NONE: OpenRequests = { approval: undefined, input: undefined }

const LATER = T0 + 60_000

describe('dependencyState', () => {
  const stateOf = (patch: Parameters<typeof aSub>[1], others: Parameters<typeof dependencyState>[1] = []) => {
    const dependency = aSub('a', patch)
    return dependencyState(dependency, [aThread('p'), dependency, ...others], LATER)
  }

  it('is completed after a normal turn, or when the sub-thread reported it', () => {
    expect(stateOf({ lastTurnStatus: 'done' })).toBe('completed')
    expect(stateOf({ lastTurnStatus: 'stopped', report: { status: 'completed', summary: '' } })).toBe('completed')
  })

  it('is failed after a failure, a stop, a report of one, a block or a deletion', () => {
    expect(stateOf({ lastTurnStatus: 'failed', lastTurnEndedAt: T0 })).toBe('failed')
    expect(stateOf({ lastTurnStatus: 'stopped' })).toBe('failed')
    expect(stateOf({ lastTurnStatus: 'done', report: { status: 'failed', summary: '' } })).toBe('failed')
    expect(stateOf({ lastTurnStatus: 'done', report: { status: 'blocked', summary: '' } })).toBe('failed')
    expect(stateOf({ parent: link({ blockedBy: { title: 'x', reason: 'failed' } }) })).toBe('failed')
    expect(dependencyState(undefined, [], LATER)).toBe('failed')
  })

  it('is pending while it works, waits for its own sub-threads or may still go on after a limit', () => {
    expect(stateOf({ turnStartedAt: T0 })).toBe('pending')
    const working = aSub('b', { parent: link({ threadId: 'a' }), turnStartedAt: T0 })
    expect(stateOf({ lastTurnStatus: 'done' }, [working])).toBe('pending')
    expect(stateOf({ lastTurnStatus: 'failed', lastTurnEndedAt: LATER - 1000 })).toBe('pending')
    const limit = { hitAt: T0, resetsAt: LATER, resumeAt: LATER }
    expect(stateOf({ lastTurnStatus: 'failed', lastTurnEndedAt: T0, limit })).toBe('pending')
  })

  it('is pending while its question is open, even when its turn ended', () => {
    const asker = aSub('a', { lastTurnStatus: 'done' })
    const threads = [aThread('p', { items: [aQuestion('q', 'a')] }), asker]
    expect(dependencyState(asker, threads, LATER)).toBe('pending')
  })
})

describe('workerState', () => {
  const textOf = (sub: ReturnType<typeof aSub>, requests = NONE, others: Array<ReturnType<typeof aSub>> = []) =>
    stateText(workerState(sub, [aThread('p'), sub, ...others], requests, LATER))

  it('names what a sub-thread waits for', () => {
    expect(textOf(waitingSub('b'))).toBe('waiting for a free slot')
    const phase = waitingSub('b', { dependsOn: ['a', 'c'] })
    const others = [aSub('a', { turnStartedAt: T0 }), aSub('c', { lastTurnStatus: 'done' })]
    expect(textOf(phase, NONE, others)).toBe('waiting for "Thread a"')
  })

  it('tells starting from running', () => {
    expect(textOf(aSub('a', { turnStartedAt: T0, items: [aPrompt('go')] }))).toBe('starting')
    expect(textOf(aSub('a', { turnStartedAt: T0, items: [aPrompt('go'), aReply('hm')] }))).toBe('running')
  })

  it('puts what needs an answer before everything else', () => {
    const running = aSub('a', { turnStartedAt: T0 })
    const approval = { requestId: '7', kind: 'command' as const, tool: 'Bash', detail: 'pnpm test\nsecond line' }
    expect(textOf(running, { approval, input: undefined })).toBe(
      'needs approval for Bash: “pnpm test second line” (requestId 7)'
    )
    expect(textOf(running, { approval: undefined, input: 'Which one?' })).toBe('asked the user: “Which one?”')
    const asked = workerState(running, [aThread('p', { items: [aQuestion('q', 'a')] }), running], NONE, LATER)
    expect(stateText(asked)).toBe('asked you: “Which port?” (questionId q)')
    expect(needsAnswer(asked)).toBe(true)
    expect(needKey('a', asked)).toBe('a/q')
  })

  it('prefers the report over how the turn ended', () => {
    const report = { status: 'failed' as const, summary: 'Two tests fail' }
    expect(textOf(aSub('a', { lastTurnStatus: 'done', report }))).toBe('failed (“Two tests fail”)')
    expect(textOf(aSub('a', { lastTurnStatus: 'done' }))).toBe('completed')
    expect(textOf(aSub('a', { lastTurnStatus: 'stopped' }))).toBe('stopped')
  })

  it('says why a phase never started', () => {
    const blocked = aSub('b', { parent: link({ blockedBy: { title: 'Phase 1', reason: 'failed' } }) })
    expect(textOf(blocked)).toBe('blocked: "Phase 1" did not complete, so this never started')
  })

  it('writes one line per thread', () => {
    const sub = aSub('a', { title: 'Tests', lastTurnStatus: 'done' })
    expect(threadLine({ thread: sub, account: 'Claude (Work)', role: 'sub-thread', state: { kind: 'stopped' } })).toBe(
      '- a "Tests" (sub-thread): stopped, on Claude (Work), workspace own'
    )
  })
})
