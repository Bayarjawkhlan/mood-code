import { newId } from '@/features/workspace/store'
import { LOOKS_KEPT, LOOK_KEPT_MS } from './constants'

type Kept = { about: string; at: number; key: string }

// What a phone was asked, so that its yes counts only for what it was about: `key` holds every fact in the question.
export const lookShelf = () => {
  const kept = new Map<string, Kept>()
  return {
    put: (about: string, key: string) => {
      const id = newId()
      kept.set(id, { about, at: Date.now(), key })
      for (const oldest of kept.keys()) {
        if (kept.size <= LOOKS_KEPT) break
        kept.delete(oldest)
      }
      return id
    },
    find: (id: string, about: string) => {
      const found = kept.get(id)
      return found?.about === about && Date.now() - found.at <= LOOK_KEPT_MS ? found.key : null
    }
  }
}
