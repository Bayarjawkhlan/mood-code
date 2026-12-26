import { newId } from '@/features/workspace/store'
import { LOOKS_KEPT, LOOK_KEPT_MS } from './constants'

type Kept = { about: string; at: number; key: string }

// What a phone was asked, so that its yes counts only for what it was about. `key` holds every fact that could change
// somebody's mind. Counts alone are not enough: work that goes for good belongs in it by its content.
export const lookShelf = () => {
  const kept = new Map<string, Kept>()
  const find = (id: string, about: string) => {
    const found = kept.get(id)
    return found?.about === about && Date.now() - found.at <= LOOK_KEPT_MS ? found.key : null
  }
  return {
    find,
    // For what must not happen twice on one yes.
    take: (id: string, about: string) => {
      const key = find(id, about)
      if (key !== null) kept.delete(id)
      return key
    },
    put: (about: string, key: string) => {
      const id = newId()
      kept.set(id, { about, at: Date.now(), key })
      for (const oldest of kept.keys()) {
        if (kept.size <= LOOKS_KEPT) break
        kept.delete(oldest)
      }
      return id
    }
  }
}
