import { describe, expect, it } from 'vitest'
import type { Thread, ThreadBot } from '@/features/workspace/types'
import { botHandle, botThreadIds, chatOf, needsYouCount, pickBotProject, workersOf } from './views'

const thread = (id: string, bot: ThreadBot | undefined, patch: Partial<Thread> = {}) =>
  ({ id, bot, archivedAt: null, turnStartedAt: null, lastTurnEndedAt: null, updatedAt: 0, ...patch }) as Thread

const worker = (botId: string): ThreadBot => ({ botId, role: 'worker', source: 'chat', requester: null })

describe('botHandle', () => {
  it('follows the Rust slug rule', () => {
    expect(botHandle('Moss')).toBe('moss')
    expect(botHandle('  Fern  Bot! ')).toBe('fern-bot')
    expect(botHandle('Ünïcode')).toBe('n-code')
    expect(botHandle('日本')).toBe('bot')
    expect(botHandle('a'.repeat(50))).toHaveLength(32)
  })
})

describe('bot threads', () => {
  const threads = [
    thread('archived-chat', { botId: 'b1', role: 'chat' }, { archivedAt: 2 }),
    thread('chat', { botId: 'b1', role: 'chat' }),
    thread('old', worker('b1'), { updatedAt: 1 }),
    thread('new', worker('b1'), { updatedAt: 5 }),
    thread('gone', worker('b1'), { archivedAt: 3 }),
    thread('other', worker('b2')),
    thread('plain', undefined)
  ]

  it('finds the chat and the live workers, newest first', () => {
    expect(chatOf(threads, 'b1')?.id).toBe('chat')
    expect(chatOf(threads, 'b3')).toBeNull()
    expect(workersOf(threads, 'b1').map((item) => item.id)).toEqual(['new', 'old'])
    expect(botThreadIds(threads, 'b1')).toEqual(['archived-chat', 'chat', 'old', 'new', 'gone'])
  })

  it('counts approvals and questions across the bot threads', () => {
    expect(needsYouCount(['chat', 'new'], { chat: [1, 2], other: [1] }, { new: [1] })).toBe(3)
    expect(needsYouCount([], {}, {})).toBe(0)
  })
})

describe('pickBotProject', () => {
  const cors = { id: 'p1', name: 'cors', path: '/w/cors' }
  const signer = { id: 'p2', name: 'itsdangerous', path: '/w/its' }
  const bot = { name: 'Moss', projects: [cors, signer] }
  const known = [cors, signer]

  it('picks by name or id', () => {
    expect(pickBotProject(bot, known, 'CORS')).toEqual({ project: cors })
    expect(pickBotProject(bot, known, 'p2')).toEqual({ project: signer })
  })

  it('takes the only project when none is named', () => {
    expect(pickBotProject({ name: 'Moss', projects: [cors] }, known, null)).toEqual({ project: cors })
  })

  it('refuses unknown, ambiguous and removed projects', () => {
    expect(pickBotProject(bot, known, null)).toHaveProperty('refusal')
    expect(pickBotProject(bot, known, 'flask')).toHaveProperty('refusal')
    expect(pickBotProject(bot, [], 'cors')).toHaveProperty('refusal')
  })
})
