import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DictationEvent, DictationOptions, RecordingStart } from '@/lib/ipc'
import { createDictationRunner } from './runner'
import type { RunnerState } from './runner'

const { backend, toast } = vi.hoisted(() => {
  vi.stubGlobal('document', { documentElement: {} })
  return {
    backend: { voiceDictationStart: vi.fn(), voiceDictationStop: vi.fn(), voiceDictationCancel: vi.fn() },
    toast: Object.assign(vi.fn(), { error: vi.fn() })
  }
})
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/ipc', () => ({ ipc: backend }))

const options = { model: 'whisper-base' } as DictationOptions

const begin = async () => {
  let send = (_event: DictationEvent) => {}
  let answer = (_start: RecordingStart) => {}
  backend.voiceDictationStart.mockImplementation((_options: DictationOptions, onEvent: typeof send) => {
    send = onEvent
    return new Promise<RecordingStart>((resolve) => {
      answer = resolve
    })
  })
  const states: Array<RunnerState> = []
  const ended: Array<string> = []
  const runner = createDictationRunner((state) => states.push(state))
  const started = runner.start(() => Promise.resolve(options), {
    onPiece: () => {},
    onEnd: (text) => ended.push(text)
  })
  const isStarting = states.at(-1)?.activity === 'starting'
  await Promise.resolve()
  const reply = async (start: RecordingStart) => {
    answer(start)
    await started
  }
  return { runner, states, ended, isStarting, reply, send: (event: DictationEvent) => send(event) }
}

const record = async () => {
  const run = await begin()
  run.send({ type: 'starting', id: 7 })
  await run.reply({ type: 'recording', id: 7, fellBack: false })
  run.send({ type: 'piece', text: 'Open the', revised: null })
  return run
}

describe('createDictationRunner', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    backend.voiceDictationStop.mockResolvedValue(undefined)
    backend.voiceDictationCancel.mockResolvedValue(undefined)
  })

  it('ends a dictation stopped before the microphone opened', async () => {
    const { runner, states, ended, isStarting, reply, send } = await begin()
    expect(isStarting).toBe(true)
    send({ type: 'starting', id: 7 })
    runner.stop()
    expect(backend.voiceDictationStop).toHaveBeenCalledWith(7)
    await reply({ type: 'ended' })
    expect(ended).toEqual([''])
    expect(states.at(-1)?.activity).toBe('idle')
  })

  it('cancels a dictation that was stopped before its id was known', async () => {
    const { runner, ended, reply, send } = await begin()
    runner.stop()
    expect(ended).toEqual([''])
    send({ type: 'starting', id: 7 })
    expect(backend.voiceDictationCancel).toHaveBeenCalledWith(7)
    await reply({ type: 'ended' })
    expect(ended).toEqual([''])
  })

  it('closes the microphone and hands over the text once the last words are in', async () => {
    const { runner, states, send } = await record()
    const then = vi.fn()
    runner.finish(then)
    expect(backend.voiceDictationStop).toHaveBeenCalledWith(7)
    expect(states.at(-1)).toEqual({ activity: 'recording', isFinishing: true })
    send({ type: 'stopped' })
    send({ type: 'piece', text: 'file.', revised: 'Open the file.' })
    expect(then).not.toHaveBeenCalled()
    send({ type: 'finished', outcome: 'text' })
    expect(then.mock.calls).toEqual([['Open the file.']])
    expect(states.at(-1)).toEqual({ activity: 'idle', isFinishing: false })
  })

  it('waits for the last words after a stop too', async () => {
    const { runner, send } = await record()
    runner.stop()
    send({ type: 'stopped' })
    const then = vi.fn()
    runner.finish(then)
    expect(backend.voiceDictationStop).toHaveBeenCalledTimes(1)
    send({ type: 'finished', outcome: 'text' })
    expect(then).toHaveBeenCalledOnce()
  })

  it('hands over nothing when the engine fails, and says why', async () => {
    const { runner, ended, send } = await record()
    const then = vi.fn()
    runner.finish(then)
    send({ type: 'failed', message: 'no memory' })
    expect(then).not.toHaveBeenCalled()
    expect(ended).toEqual(['Open the'])
    expect(toast.error).toHaveBeenCalledOnce()
  })

  it('keeps the text and the last words when the finish is abandoned', async () => {
    const { runner, ended, send } = await record()
    const then = vi.fn()
    expect(runner.abandonFinish()).toBe(false)
    runner.finish(then)
    expect(runner.abandonFinish()).toBe(true)
    send({ type: 'piece', text: 'file.', revised: null })
    send({ type: 'finished', outcome: 'text' })
    expect(then).not.toHaveBeenCalled()
    expect(ended).toEqual(['Open the file.'])
  })

  it('hands over at once when nothing is dictated', () => {
    const then = vi.fn()
    createDictationRunner(() => {}).finish(then)
    expect(then).toHaveBeenCalledOnce()
  })
})
