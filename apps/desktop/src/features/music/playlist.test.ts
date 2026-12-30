import { describe, expect, it } from 'vitest'
import type { MusicNow, MusicTrack } from '@/lib/ipc'
import { formatLength, placeTrack, playableTracks, positionAt } from './playlist'

const now = (change: Partial<MusicNow>): MusicNow => ({
  status: 'playing',
  trackId: 'a',
  position: 10,
  measuredAt: 1000,
  volume: 0.5,
  shuffle: false,
  trouble: null,
  ...change
})

const track = (id: string, change: Partial<MusicTrack> = {}): MusicTrack => ({
  id,
  title: id,
  artist: null,
  seconds: 60,
  isDefault: true,
  source: null,
  license: null,
  isOn: true,
  problem: null,
  ...change
})

describe('positionAt', () => {
  it('runs on while the track plays and stops at its end', () => {
    expect(positionAt(now({}), 60, 6000)).toBe(15)
    expect(positionAt(now({}), 60, 600_000)).toBe(60)
  })

  it('stands still while paused or held by dictation', () => {
    expect(positionAt(now({ status: 'paused' }), 60, 6000)).toBe(10)
    expect(positionAt(now({ status: 'held' }), 60, 6000)).toBe(10)
  })
})

it('formats lengths', () => {
  expect([0, 9.9, 61, 3725].map(formatLength)).toEqual(['0:00', '0:09', '1:01', '1:02:05'])
})

it('lists only what can play', () => {
  const rows = [track('a'), track('b', { isOn: false }), track('c', { isDefault: false })]
  expect(playableTracks({ rows, defaultsOn: true }).map((row) => row.id)).toEqual(['a', 'c'])
  expect(playableTracks({ rows, defaultsOn: false }).map((row) => row.id)).toEqual(['c'])
})

it('places a dragged track beside another', () => {
  expect(placeTrack(['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a'])
  expect(placeTrack(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
  expect(placeTrack(['a', 'b', 'c'], 'a', 'a', 'after')).toEqual(['a', 'b', 'c'])
  expect(placeTrack(['a', 'b'], 'x', 'a', 'after')).toEqual(['a', 'b'])
})
