import { create } from 'zustand'
import { isIdeWindow } from '@/lib/window'
import { LOST_AFTER_MS } from './constants'
import { IDLE, isOnBreak } from './engine'
import type { PomodoroShared } from './types'

// `heardAt` is when the main window last spoke; the main window itself never reads it.
type PomodoroStore = PomodoroShared & { heardAt: number }

export const usePomodoro = create<PomodoroStore>()(() => ({ ...IDLE, waiting: 0, heardAt: 0 }))

// An IDE window drops the layer by itself, so a main window that crashed cannot leave it locked.
export const isLayerShown = ({ phase, heardAt }: PomodoroStore, now: number) =>
  isOnBreak(phase) && (!isIdeWindow || now - heardAt < LOST_AFTER_MS)

export const isBreakLayerUp = () => isLayerShown(usePomodoro.getState(), Date.now())

const until = (isMet: (state: PomodoroStore) => boolean) =>
  new Promise<void>((resolve) => {
    if (isMet(usePomodoro.getState())) return resolve()
    const stop = usePomodoro.subscribe((state) => {
      if (!isMet(state)) return
      stop()
      resolve()
    })
  })

export const breakEnded = () => until(({ phase }) => phase.kind !== 'break')

export const layerGone = () => until(({ phase }) => !isOnBreak(phase))
