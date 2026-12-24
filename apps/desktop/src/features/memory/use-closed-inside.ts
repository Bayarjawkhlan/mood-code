import { useEffect, useState } from 'react'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'
import { useMemory } from './store'
import { accessSaved } from './utils'

const NONE: ReadonlyArray<string> = []

// The names of the projects in this folder that keep their memory to themselves.
export const useClosedInside = (path: string) => {
  const [names, setNames] = useState(NONE)
  const disabled = useMemory((state) => state.disabledProjects)
  const closed = useMemory((state) => state.privateProjects)
  const projects = useWorkspace((state) => state.projects)

  useEffect(() => {
    let isCurrent = true
    void accessSaved()
      .then(() => ipc.memoryClosedInside(path))
      .then((found) => {
        if (isCurrent) setNames(found)
      })
      .catch((error: unknown) => console.error('Could not look for closed projects in a folder', error))
    return () => {
      isCurrent = false
    }
  }, [path, disabled, closed, projects])

  return names
}
