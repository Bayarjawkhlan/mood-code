import '@/lib/test-page'
import { describe, expect, it } from 'vitest'
import { aThread } from '@/features/orchestration/fixtures'
import type { Thread, UserItem } from '@/features/workspace/types'
import { promptActions, rewindBlockedReason, threadActions } from './actions'

const able = { fork: true, rewind: true }

const actions = (patch: Partial<Thread> = {}, capabilities = able) =>
  threadActions(aThread('t', { externalId: 'session', ...patch }), capabilities)

const prompt = (patch: Partial<UserItem> = {}): UserItem => ({
  id: 'p',
  kind: 'user',
  text: 'go',
  images: [],
  messageId: 'm',
  fileSnapshot: { kind: 'turn', turn: 0 },
  ...patch
})

describe('threadActions', () => {
  it('allows everything on a plain thread of an agent that can', () => {
    expect(actions()).toEqual({ rename: true, pin: true, fork: true, forkFromPrompt: true, rewind: 'chat' })
  })

  it('leaves an agent that cannot rewind its files only', () => {
    expect(actions({}, { fork: false, rewind: false })).toMatchObject({ fork: false, rewind: 'filesOnly' })
  })

  it('goes back nowhere while turns run on another computer', () => {
    expect(actions({ runsOn: 'env' })).toMatchObject({ fork: true, forkFromPrompt: false, rewind: 'none' })
  })

  it('forks nothing before the first prompt', () => {
    expect(actions({ externalId: null })).toMatchObject({ fork: false, forkFromPrompt: false })
  })

  it('keeps the name of a bot’s home chat and pins no bot chat or schedule run', () => {
    expect(actions({ bot: { botId: 'b', role: 'chat' } })).toMatchObject({ rename: false, pin: false, fork: false })
    expect(actions({ bot: { botId: 'b', role: 'chat', side: true } })).toMatchObject({ rename: true, pin: false })
    expect(actions({ schedule: { scheduleId: 's', role: 'run' } })).toMatchObject({ rename: true, pin: false })
  })
})

describe('promptActions', () => {
  it('follows what the prompt knows', () => {
    expect(promptActions(prompt())).toEqual({ rewind: true, restoreFiles: true, fork: true })
    expect(promptActions(prompt({ fileSnapshot: { kind: 'notGitRepo' } }))).toMatchObject({ restoreFiles: false })
    expect(promptActions(prompt({ messageId: null }))).toEqual({ rewind: false, restoreFiles: true, fork: false })
    expect(promptActions(prompt({ imported: true }))).toEqual({ rewind: false, restoreFiles: false, fork: false })
    expect(rewindBlockedReason(prompt({ beforeHandoff: true, messageId: null }), { canRewindChat: true })).toContain(
      'hand-off'
    )
  })
})
