import { describe, expect, it } from 'vitest'
import {
  closeQuestions,
  handoffPrompt,
  markSent,
  markUnsent,
  pendingDelivery,
  requesterOf,
  resultIdsOf,
  settleQuestion,
  wasRead,
  withPending
} from './delivery'
import { T0, aPrompt, aQuestion, aReply, aResult, aThread } from './fixtures'

describe('pendingDelivery', () => {
  it('holds results and open questions the parent has not got yet', () => {
    const items = [
      aResult('a'),
      aResult('b', { delivered: true }),
      aQuestion('q1', 'c', { options: ['8080', '3000'] }),
      aQuestion('q2', 'c', { answer: { text: 'x', by: 'user' } }),
      aQuestion('q3', 'c', { closed: true })
    ]
    const pending = pendingDelivery(items)
    expect(pending.map(({ id, senderId }) => [id, senderId])).toEqual([
      ['r-a', 'a'],
      ['q1', 'c']
    ])
    expect(pending[0]?.text).toBe('Result of a')
    expect(pending[1]?.text).toContain('- 3000')
    expect(pending[1]?.text).toContain('questionId q1')
    expect(pendingDelivery(markSent(items, new Set(['r-a', 'q1']), T0))).toEqual([])
  })

  it('goes with the next prompt after a failed or stopped turn, but not with a slash command', () => {
    const sent = withPending(['Result of a'], 'go on')
    expect(sent?.startsWith('Result of a')).toBe(true)
    expect(sent?.endsWith('go on')).toBe(true)
    expect(withPending(['Result of a'], '/compact')).toBeNull()
    expect(withPending([], 'go on')).toBeNull()
  })

  it('comes back when the turn that carried it never reached the agent', () => {
    const items = [aResult('a')]
    const sent = markSent(items, new Set(['r-a']), T0)
    expect(sent[0]).toMatchObject({ delivered: true, deliveredAt: T0 })
    expect(markUnsent(sent, new Set(['r-a']))).toEqual(items)
    expect(wasRead([aPrompt('x'), { id: 'n', kind: 'notice', text: 'no', tone: 'error' }])).toBe(false)
    expect(wasRead([aPrompt('x'), aReply('hm')])).toBe(true)
  })

  it('finds the results a wait or a read hands over', () => {
    expect(resultIdsOf([aResult('a'), aResult('b')], new Set(['b']))).toEqual(['r-b'])
  })
})

describe('settleQuestion', () => {
  it('keeps the first answer and says who gave it', () => {
    const first = settleQuestion([aQuestion('q', 'a')], 'q', { text: '8080', by: 'user' })
    if (first.kind !== 'answered') throw new Error(first.kind)
    expect(first.question.threadId).toBe('a')
    const second = settleQuestion(first.items, 'q', { text: '3000', by: 'agent' })
    expect(second).toEqual({ kind: 'already', answer: { text: '8080', by: 'user' } })
  })

  it('refuses an answer after the sub-thread stopped', () => {
    const items = closeQuestions([aQuestion('q', 'a'), aQuestion('r', 'b')], 'a')
    expect(settleQuestion(items, 'q', { text: 'x', by: 'user' }).kind).toBe('closed')
    expect(settleQuestion(items, 'r', { text: 'x', by: 'user' }).kind).toBe('answered')
    expect(settleQuestion(items, 'none', { text: 'x', by: 'user' }).kind).toBe('unknown')
  })
})

describe('requesterOf', () => {
  const request = {
    source: 'github' as const,
    requestId: 'r',
    requester: 'octocat',
    asker: 'asker' as const,
    access: 'supervised' as const,
    reference: null,
    url: null,
    text: null,
    trigger: null,
    reply: true
  }

  it('is the person behind a bot request, on the chat and on its workers', () => {
    expect(requesterOf(aThread('c', { items: [aPrompt('x', { request })] }))).toBe('octocat')
    expect(
      requesterOf(aThread('c', { items: [aPrompt('x', { request }), aPrompt('w', { wake: true, request })] }))
    ).toBe('octocat')
    const bot = { botId: 'b', role: 'worker' as const, source: 'trigger' as const, requester: 'Weekday triage' }
    expect(requesterOf(aThread('w', { bot }))).toBe('Weekday triage')
  })

  it('is nobody when the owner asked', () => {
    expect(requesterOf(aThread('c', { items: [aPrompt('x')] }))).toBeNull()
  })

  it('is the account when a comment came from the owner’s, which an agent can write from too', () => {
    const own = { ...request, asker: 'owner' as const }
    expect(requesterOf(aThread('c', { items: [aPrompt('x', { request: own })] }))).toBe('octocat')
  })
})

it('writes a hand-off that says it is one', () => {
  const text = handoffPrompt({ from: 'Login', goal: 'Ship it', context: 'c', nextSteps: 'n', where: null })
  expect(text.startsWith('[Handed off from "Login".')).toBe(true)
  expect(text).toContain('Goal:\nShip it')
})
