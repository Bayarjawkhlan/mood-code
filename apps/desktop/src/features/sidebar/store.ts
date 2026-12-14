import { create } from 'zustand'

type RailStore = {
  expandedProjects: ReadonlyArray<string>
  // `<project key>/<bucket>` of the Settled and Snoozed groups that are open, and of those showing every row.
  openParked: ReadonlyArray<string>
  allParked: ReadonlyArray<string>
  isCustomizing: boolean
  toggleProject: (key: string) => void
  toggleParked: (key: string) => void
  showAllParked: (key: string) => void
  setCustomizing: (isCustomizing: boolean) => void
}

const toggled = (list: ReadonlyArray<string>, key: string) =>
  list.includes(key) ? list.filter((item) => item !== key) : [...list, key]

export const useRail = create<RailStore>()((set) => ({
  expandedProjects: [],
  openParked: [],
  allParked: [],
  isCustomizing: false,
  toggleProject: (key) => set((state) => ({ expandedProjects: toggled(state.expandedProjects, key) })),
  toggleParked: (key) =>
    set((state) => ({
      openParked: toggled(state.openParked, key),
      allParked: state.allParked.filter((item) => item !== key)
    })),
  showAllParked: (key) => set((state) => ({ allParked: [...state.allParked, key] })),
  setCustomizing: (isCustomizing) => set({ isCustomizing })
}))
