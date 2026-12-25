import { useRail } from './store'
import type { SectionId } from './store'

// A search shows its matches in a folded section too, without changing what is saved.
export const useSection = (id: SectionId, isSearching: boolean) => {
  const isFolded = useRail((state) => state.foldedSections.includes(id)) && !isSearching
  const showsAll = useRail((state) => state.wholeSections.includes(id)) || isSearching
  return { isFolded, showsAll }
}
