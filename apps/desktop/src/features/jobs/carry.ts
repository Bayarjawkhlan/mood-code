import { create } from 'zustand'
import type { DropTarget } from './board'

// Where the pointer holds the card, so the copy under it starts exactly over the card.
type Grip = { x: number; y: number; width: number; dx: number; dy: number }

type Carry = { jobId: string; by: 'pointer' | 'keys'; from: DropTarget; target: DropTarget | null; grip: Grip }

type CarryStore = {
  carry: Carry | null
  // The one card the Tab key stops at; the arrow keys move from it.
  tabId: string | null
  // Where the focus goes next, asked for by code that does not know whether the board is on screen.
  wanted: { ids: ReadonlyArray<string>; column: string } | null
  start: (carry: Carry) => void
  aim: (target: DropTarget | null) => void
  end: () => void
  setTabId: (tabId: string | null) => void
  want: (wanted: CarryStore['wanted']) => void
}

export const useCarry = create<CarryStore>()((set) => ({
  carry: null,
  tabId: null,
  wanted: null,
  start: (carry) => set({ carry }),
  aim: (target) => set((state) => (state.carry ? { carry: { ...state.carry, target } } : state)),
  end: () => set({ carry: null }),
  setTabId: (tabId) => set({ tabId }),
  want: (wanted) => set({ wanted })
}))
