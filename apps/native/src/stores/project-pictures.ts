import type { ProjectView } from '@mood-code/protocol'
import { create } from 'zustand'

// Data URLs by picture id. A changed picture has a new id.
export const useProjectPictures = create<Record<string, string>>(() => ({}))

export function setProjectPicture(pictureId: string, uri: string) {
  useProjectPictures.setState({ [pictureId]: uri })
}

export function keepPicturesOf(projects: readonly ProjectView[]) {
  const wanted = new Set(projects.map((project) => project.pictureId))
  const known = useProjectPictures.getState()
  const kept = Object.entries(known).filter(([id]) => wanted.has(id))
  if (kept.length < Object.keys(known).length) useProjectPictures.setState(Object.fromEntries(kept), true)
}

export function resetProjectPictures() {
  useProjectPictures.setState({}, true)
}
