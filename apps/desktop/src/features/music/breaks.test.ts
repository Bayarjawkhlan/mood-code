import { beforeEach, expect, it, vi } from 'vitest'
import { IDLE } from '@/features/pomodoro/engine'
import { usePomodoro } from '@/features/pomodoro/store'
import { useSettings } from '@/features/settings/store'
import type { MusicNow } from '@/lib/ipc'
import { useMusic } from './store'
import { watchBreaks } from './utils'

const { musicPause, musicPlay } = vi.hoisted(() => ({
  musicPause: vi.fn(() => Promise.resolve()),
  musicPlay: vi.fn(() => Promise.resolve())
}))
vi.mock('@/lib/ipc', () => ({ ipc: { musicPause, musicPlay } }))
vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const setStatus = (status: MusicNow['status']) => useMusic.setState(({ now }) => ({ now: { ...now, status } }))
const startBreak = () => usePomodoro.setState({ phase: { kind: 'break', endsAt: 1, isLong: false } })
const closeBreak = () => usePomodoro.setState({ phase: { kind: 'idle' } })

beforeEach(() => {
  vi.clearAllMocks()
  usePomodoro.setState({ ...IDLE })
  useSettings.setState({ pomodoroPausesMusic: true })
  setStatus('playing')
  return watchBreaks()
})

it('pauses the music for a break and plays on once the layer is closed', () => {
  startBreak()
  expect(musicPause).toHaveBeenCalledOnce()
  setStatus('paused')
  usePomodoro.setState({ phase: { kind: 'breakOver', isLong: false } })
  expect(musicPlay).not.toHaveBeenCalled()
  closeBreak()
  expect(musicPlay).toHaveBeenCalledOnce()
})

it('leaves music alone that was paused before the break', () => {
  setStatus('paused')
  startBreak()
  closeBreak()
  expect(musicPause).not.toHaveBeenCalled()
  expect(musicPlay).not.toHaveBeenCalled()
})

it('does nothing while the switch is off', () => {
  useSettings.setState({ pomodoroPausesMusic: false })
  startBreak()
  closeBreak()
  expect(musicPause).not.toHaveBeenCalled()
})
