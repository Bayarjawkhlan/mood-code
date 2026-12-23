import { create } from 'zustand'
import { isRecord } from '@/lib/parse'

const MAX_FOLDS = 300

type PagesStore = {
  // By file path, for pages the person folded or opened against the setting.
  folds: Record<string, boolean>
  setFolded: (path: string, isFolded: boolean) => void
}

export const usePages = create<PagesStore>()((set) => ({
  folds: {},
  setFolded: (path, isFolded) =>
    set(({ folds: { [path]: _old, ...rest } }) => ({
      folds: Object.fromEntries([...Object.entries(rest), [path, isFolded] as const].slice(-MAX_FOLDS))
    }))
}))

export const pagesSnapshot = () => ({ folds: usePages.getState().folds })

export const hydratePages = (raw: unknown) => {
  const folds = isRecord(raw) && isRecord(raw.folds) ? Object.entries(raw.folds) : []
  usePages.setState({
    folds: Object.fromEntries(
      folds.filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean').slice(-MAX_FOLDS)
    )
  })
}
