import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAsker } from './asker'
import { ASK_AGAIN_MS, ASK_AGAIN_TIMES, CONTENT_MODIFIED } from './constants'

const outrun = { code: CONTENT_MODIFIED, message: 'content modified' }

describe('asker', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('asks once for many key presses', async () => {
    const work = vi.fn(() => Promise.resolve())
    const asker = createAsker(work)
    for (let press = 0; press < 20; press++) asker.ask(100)
    await vi.advanceTimersByTimeAsync(5000)
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('asks again while the server is outrun, but not for ever', async () => {
    const work = vi.fn(() => Promise.reject(outrun))
    createAsker(work).ask(0)
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS * 20)
    expect(work).toHaveBeenCalledTimes(1 + ASK_AGAIN_TIMES)
  })

  it('stays quiet after another failure or a stop', async () => {
    const failing = vi.fn(() => Promise.reject(new Error('no')))
    createAsker(failing).ask(0)
    const stopped = vi.fn(() => Promise.reject(outrun))
    const asker = createAsker(stopped)
    asker.ask(0)
    await vi.advanceTimersByTimeAsync(10)
    asker.stop()
    await vi.advanceTimersByTimeAsync(ASK_AGAIN_MS * 5)
    expect(failing).toHaveBeenCalledTimes(1)
    expect(stopped).toHaveBeenCalledTimes(1)
  })
})
