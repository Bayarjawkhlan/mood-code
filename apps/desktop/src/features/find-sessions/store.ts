import { create } from 'zustand'

type FindSessionsStore = {
  isOpen: boolean
  setOpen: (isOpen: boolean) => void
}

export const useFindSessions = create<FindSessionsStore>()((set) => ({
  isOpen: false,
  setOpen: (isOpen) => set({ isOpen })
}))
