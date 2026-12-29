import { create } from 'zustand'
import type { TourStop } from './types'

type TourStore = {
  isOpen: boolean
  // Empty until the tour is on screen: over the setup it waits until that is left.
  stops: ReadonlyArray<TourStop>
  // What the setup would have done without the tour, such as opening New thread.
  next: (() => void) | null
  start: (next?: () => void) => void
  setStops: (stops: ReadonlyArray<TourStop>) => void
  finish: () => void
  end: () => void
}

export const useTour = create<TourStore>()((set, get) => ({
  isOpen: false,
  stops: [],
  next: null,
  start: (next) => set({ isOpen: true, next: next ?? null }),
  setStops: (stops) => set({ stops }),
  finish: () => {
    const { next, end } = get()
    end()
    next?.()
  },
  end: () => set({ isOpen: false, stops: [], next: null })
}))
