import { describe, expect, it } from 'vitest'
import { IDLE, act, clockText, minutesLeft, tick } from './engine'
import type { Pomodoro, PomodoroRules } from './types'

const MINUTE = 60_000
const rules: PomodoroRules = {
  pomodoroFocusMinutes: 25,
  pomodoroBreakMinutes: 5,
  pomodoroLongBreak: true,
  pomodoroLongBreakMinutes: 15,
  pomodoroLongBreakEvery: 4
}

const at = (now: number, lastTypedAt = Number.NEGATIVE_INFINITY) => ({ now, lastTickAt: now - 500, lastTypedAt })
const focus = (endsAt: number, focusesDone = 0): Pomodoro => ({ phase: { kind: 'focus', endsAt }, focusesDone })

describe('tick', () => {
  it('leaves a focus alone until it ends', () => {
    const running = focus(25 * MINUTE)
    expect(tick(running, at(25 * MINUTE - 1), rules)).toBe(running)
  })

  it('starts the break at once when nobody types', () => {
    expect(tick(focus(1_000), at(1_000), rules)).toEqual({
      phase: { kind: 'break', endsAt: 1_000 + 5 * MINUTE, isLong: false },
      focusesDone: 1
    })
  })

  it('waits for the typing to stop', () => {
    const waiting = tick(focus(1_000), at(1_000, 900), rules)
    expect(waiting.phase).toEqual({ kind: 'waitingForTyping', since: 1_000 })
    expect(tick(waiting, at(3_000, 2_500), rules)).toBe(waiting)
    expect(tick(waiting, at(4_500, 2_500), rules).phase.kind).toBe('break')
  })

  it('stops waiting after 30 seconds of typing', () => {
    const waiting: Pomodoro = { phase: { kind: 'waitingForTyping', since: 1_000 }, focusesDone: 0 }
    expect(tick(waiting, at(30_999, 30_900), rules)).toBe(waiting)
    expect(tick(waiting, at(31_000, 30_900), rules).phase.kind).toBe('break')
  })

  it('gives a long break after every fourth focus, unless it is off', () => {
    expect(tick(focus(0, 3), at(0), rules).phase).toEqual({ kind: 'break', endsAt: 15 * MINUTE, isLong: true })
    expect(tick(focus(0, 4), at(0), rules).phase).toMatchObject({ isLong: false })
    expect(tick(focus(0, 3), at(0), { ...rules, pomodoroLongBreak: false }).phase).toMatchObject({ isLong: false })
  })

  it('counts a sleep as long as the break that is due as that break', () => {
    const slept = (minutes: number) => ({ now: minutes * MINUTE, lastTickAt: 0, lastTypedAt: 0 })
    expect(tick(focus(10 * MINUTE, 1), slept(5), rules)).toEqual({ phase: { kind: 'idle' }, focusesDone: 1 })
    expect(tick(focus(10 * MINUTE, 1), slept(4), rules).phase.kind).toBe('focus')
    expect(tick(focus(20 * MINUTE, 3), slept(5), rules).phase.kind).toBe('focus')
    expect(tick(focus(20 * MINUTE, 3), slept(15), rules)).toEqual(IDLE)
  })

  it('ends a break, also one that ran out during a sleep, and then waits', () => {
    const resting: Pomodoro = { phase: { kind: 'break', endsAt: 1_000, isLong: false }, focusesDone: 1 }
    expect(tick(resting, at(999), rules)).toBe(resting)
    const over = tick(resting, { now: 60 * MINUTE, lastTickAt: 0, lastTypedAt: 0 }, rules)
    expect(over).toEqual({ phase: { kind: 'breakOver', isLong: false }, focusesDone: 1 })
    expect(tick(over, at(90 * MINUTE), rules)).toBe(over)
  })
})

describe('act', () => {
  it('pauses and goes on with the time that was left', () => {
    const paused = act(focus(10_000), { kind: 'pause' }, 4_000, rules)
    expect(paused.phase).toEqual({ kind: 'paused', leftMs: 6_000 })
    expect(act(paused, { kind: 'resume' }, 50_000, rules).phase).toEqual({ kind: 'focus', endsAt: 56_000 })
  })

  it('starts the next focus after a skipped break, which still counts', () => {
    const resting = act(focus(10_000, 1), { kind: 'startBreak' }, 0, rules)
    expect(act(resting, { kind: 'skipBreak' }, 1_000, rules)).toEqual(focus(1_000 + 25 * MINUTE, 2))
  })

  it('ignores an action that does not fit the phase', () => {
    const running = focus(10_000)
    expect(act(running, { kind: 'startFocus' }, 0, rules)).toBe(running)
    expect(act(running, { kind: 'skipBreak' }, 0, rules)).toBe(running)
    expect(act(IDLE, { kind: 'startBreak' }, 0, rules)).toBe(IDLE)
    const over: Pomodoro = { phase: { kind: 'breakOver', isLong: false }, focusesDone: 1 }
    expect(act(over, { kind: 'skipBreak' }, 0, rules)).toBe(over)
  })

  it('forgets the count on stop', () => {
    expect(act(focus(10_000, 3), { kind: 'stop' }, 0, rules)).toEqual(IDLE)
  })
})

describe('the texts', () => {
  it('shows minutes and seconds and never zero', () => {
    expect(clockText(25 * MINUTE)).toBe('25:00')
    expect(clockText(65_000)).toBe('1:05')
    expect(clockText(180 * MINUTE)).toBe('180:00')
    expect(clockText(0)).toBe('0:01')
    expect(clockText(-5_000)).toBe('0:01')
  })

  it('rounds minutes up', () => {
    expect(minutesLeft(61_000)).toBe(2)
    expect(minutesLeft(10)).toBe(1)
  })
})
