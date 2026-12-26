import type { BotHomeView, BotView } from '@mood-code/protocol'
import { beforeEach, describe, expect, it } from 'vitest'

import { patchBot, patchBotHome, resetBots, setBotHome, setBotHomeError, setBots, useBots } from './bots'

const bot = (id: string) => ({ id, name: id, paused: false }) as BotView
const home = (botId: string) => ({ botId, doneOmitted: 0 }) as BotHomeView

describe('bots store', () => {
  beforeEach(resetBots)

  it('replaces the whole list in the order sent and forgets the page of a bot that is gone', () => {
    setBots([bot('moss'), bot('pixel')])
    setBotHome(home('moss'))
    setBotHome(home('pixel'))
    setBots([bot('pixel'), bot('fern')])
    expect(useBots.getState().bots?.map(({ id }) => id)).toEqual(['pixel', 'fern'])
    expect(Object.keys(useBots.getState().homes)).toEqual(['pixel'])
  })

  it('clears a page’s error once the page loads', () => {
    setBotHomeError('moss', 'offline')
    setBotHomeError('pixel', 'offline')
    setBotHome(home('moss'))
    expect(useBots.getState().homeErrors).toEqual({ pixel: 'offline' })
  })

  it('patches only what it has', () => {
    patchBot('moss', { paused: true })
    patchBotHome('moss', (known) => ({ ...known, doneOmitted: 1 }))
    expect(useBots.getState()).toMatchObject({ bots: null, homes: {} })
    setBots([bot('moss'), bot('pixel')])
    patchBot('moss', { paused: true })
    expect(useBots.getState().bots?.map(({ paused }) => paused)).toEqual([true, false])
  })
})
