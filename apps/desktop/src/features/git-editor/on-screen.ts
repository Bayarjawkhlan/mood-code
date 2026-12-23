import type { Seen } from './conflicts'
import { useGitEditor } from './store'

const views = new Map<string, number>()

export const noteOnScreen = (path: string, seen: Seen) => {
  const before = useGitEditor.getState().onScreen[path]
  if (before?.count === seen.count && before.hasLoose === seen.hasLoose) return
  useGitEditor.setState(({ onScreen }) => ({ onScreen: { ...onScreen, [path]: seen } }))
}

// While a view shows the file its text counts; after the last one is gone the file on disk does.
export const showOnScreen = (path: string) => {
  views.set(path, (views.get(path) ?? 0) + 1)
  return () => {
    const left = (views.get(path) ?? 1) - 1
    if (left > 0) {
      views.set(path, left)
      return
    }
    views.delete(path)
    useGitEditor.setState(({ onScreen: { [path]: _gone, ...onScreen } }) => ({ onScreen }))
  }
}
