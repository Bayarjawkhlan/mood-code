import { create } from 'zustand'
import type { Unread } from './types'

type Info = { isLoading: boolean; hidden: number; unread: ReadonlyArray<Unread>; count: number }

type ExcerptsStore = {
  byTab: Readonly<Record<string, Info>>
  setInfo: (tabId: string, info: Info | null) => void
}

export const useExcerpts = create<ExcerptsStore>()((set) => ({
  byTab: {},
  setInfo: (tabId, info) =>
    set((state) => {
      const { [tabId]: _before, ...others } = state.byTab
      return { byTab: info === null ? others : { ...others, [tabId]: info } }
    })
}))
