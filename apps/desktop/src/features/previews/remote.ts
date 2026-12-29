import { create } from 'zustand'
import { isRemotePath, parseRemotePath } from '@/features/environments/mirror'
import { ipc } from '@/lib/ipc'
import { REMOTE_PREVIEW_ROOT } from './constants'

// The scheme fetches what it does not have yet, so a page finds its pictures and styles in the same way.
export const servedPath = (path: string) => {
  const at = parseRemotePath(path)
  return at === null ? path : `${REMOTE_PREVIEW_ROOT}/${at.environmentId}/${at.projectId ?? ''}/${at.relative}`
}

type Loading = { size: number; bytes: number; error: string | null }

type Loads = { loads: Readonly<Record<string, Loading>>; finished: Readonly<Record<string, number>> }

// By path, so a card and a tab of the same file show one load.
export const useLoads = create<Loads>()(() => ({ loads: {}, finished: {} }))

const setLoad = (path: string, load: Loading | null) =>
  useLoads.setState(({ loads: { [path]: _, ...rest } }) => ({
    loads: load === null ? rest : { ...rest, [path]: load }
  }))

export const loadRemoteFile = async (path: string, size: number) => {
  const running = useLoads.getState().loads[path]
  if (!isRemotePath(path) || (running && running.error === null)) return
  setLoad(path, { size, bytes: 0, error: null })
  try {
    const isLoaded = await ipc.previewLoad(path, (bytes) => setLoad(path, { size, bytes, error: null }))
    if (isLoaded) {
      useLoads.setState(({ finished }) => ({ finished: { ...finished, [path]: (finished[path] ?? 0) + 1 } }))
    }
    setLoad(path, null)
  } catch (error) {
    setLoad(path, { size, bytes: 0, error: error instanceof Error ? error.message : String(error) })
  }
}

export const cancelRemoteLoad = (path: string) => {
  ipc.previewCancelLoad(path).catch((error: unknown) => console.error('Could not cancel the load', error))
}
