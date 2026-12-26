import type { SimulatorView } from '@mood-code/protocol'
import { describe, expect, it } from 'vitest'

import type { SimulatorEvent } from '@/connection/sync'

import { NOT_WATCHED, type Watch, deviceOfThread, runningFirst, silentSeconds, watchStep } from './watch'

const PICTURE: SimulatorEvent = {
  type: 'simulatorPicture',
  deviceId: 'a',
  at: 1,
  width: 506,
  height: 1100,
  picture: 'AAAA'
}

const hear = (watch: Watch, event: SimulatorEvent, now = 1000) =>
  watchStep(watch, { type: 'event', event, deviceId: 'a', now })

describe('watchStep', () => {
  it('holds one picture and notes when the desktop was heard', () => {
    const first = hear(NOT_WATCHED, PICTURE)
    expect(first).toMatchObject({ phase: 'live', heardAt: 1000, picture: { width: 506, height: 1100 } })
    const next = hear(first, { ...PICTURE, picture: 'BBBB' }, 1500)
    expect(next.picture?.uri).toBe('data:image/jpeg;base64,BBBB')
    const still = hear(next, { type: 'simulatorUnchanged', deviceId: 'a', at: 2 }, 3500)
    expect(still).toMatchObject({ heardAt: 3500, picture: next.picture })
  })

  it('ignores another device', () => {
    expect(hear(NOT_WATCHED, { ...PICTURE, deviceId: 'b' })).toBe(NOT_WATCHED)
  })

  it('says why a watch ended, keeps the last picture and hears nothing more', () => {
    const live = hear(NOT_WATCHED, PICTURE)
    const ended = hear(live, { type: 'simulatorWatchEnded', deviceId: 'a', reason: 'failed', message: 'Gone.' })
    expect(ended).toMatchObject({ phase: 'ended', reason: 'failed', message: 'Gone.', picture: live.picture })
    expect(hear(ended, PICTURE)).toBe(ended)
    expect(watchStep(ended, { type: 'start' })).toMatchObject({ phase: 'starting', heardAt: null })
  })
})

describe('silentSeconds', () => {
  it('calls a picture old after five seconds without an event', () => {
    expect(silentSeconds(null, 9000)).toBeNull()
    expect(silentSeconds(1000, 5999)).toBeNull()
    expect(silentSeconds(1000, 6000)).toBe(5)
    expect(silentSeconds(1000, 13_400)).toBe(12)
  })
})

describe('devices', () => {
  const device = (id: string, patch: Partial<SimulatorView>): SimulatorView => ({
    id,
    platform: 'ios',
    name: id,
    runtime: null,
    state: 'shutdown',
    kind: 'phone',
    takesInput: true,
    ...patch
  })

  it('puts running ones first and keeps the order otherwise', () => {
    const list = [device('a', {}), device('b', { state: 'booted' }), device('c', {}), device('d', { state: 'booting' })]
    expect(runningFirst(list).map(({ id }) => id)).toEqual(['b', 'd', 'a', 'c'])
  })

  it('finds the one a thread uses', () => {
    const list = [device('a', {}), device('b', { usedBy: [{ threadId: 't', name: 'Fix' }] })]
    expect(deviceOfThread(list, 't')?.id).toBe('b')
    expect(deviceOfThread(list, 'other')).toBeUndefined()
  })
})
