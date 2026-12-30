import { create } from 'zustand'
import type { MusicState } from '@/lib/ipc'

export const useMusic = create<MusicState>()(() => ({
  now: {
    status: 'stopped',
    trackId: null,
    position: 0,
    measuredAt: 0,
    volume: 0.5,
    shuffle: false,
    trouble: null
  },
  library: { rows: [], defaultsOn: true, folder: null, folderProblem: null, isReading: false, saveProblem: null }
}))
