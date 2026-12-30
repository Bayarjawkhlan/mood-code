import { useEffect, useState } from 'react'
import { onFilesChanged } from '@/features/environments/utils'
import { projectRootOf } from '@/features/workspace/project-root'
import { ipc } from '@/lib/ipc'
import type { PreviewInfo } from '@/lib/ipc'
import { useLoads } from './remote'

type FileInfo = { path: string; info: PreviewInfo | null; error: string | null }

const READ_DELAY_MS = 100

const readInfo = (path: string) => {
  const root = projectRootOf(path)
  return root === null ? ipc.previewFile(path) : ipc.previewRead(root, path)
}

const isSame = (a: PreviewInfo | null, b: PreviewInfo) =>
  a?.modifiedMs === b.modifiedMs && a.size === b.size && a.needsLoad === b.needsLoad

// Reading it also lets the file, and what is beside it in its project, through the preview scheme.
export const useFileInfo = (path: string): Pick<FileInfo, 'info' | 'error'> => {
  const [read, setRead] = useState<FileInfo | null>(null)
  const loaded = useLoads((state) => state.finished[path])

  useEffect(() => {
    let isCurrent = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      readInfo(path).then(
        (info) => {
          if (isCurrent)
            setRead((before) =>
              before?.path === path && isSame(before.info, info) ? before : { path, info, error: null }
            )
        },
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error)
          if (isCurrent) setRead({ path, info: null, error: message })
        }
      )
    }
    look()
    const unlisten = onFilesChanged((paths) => {
      if (!paths.includes(path)) return
      clearTimeout(timer)
      timer = setTimeout(look, READ_DELAY_MS)
    })
    window.addEventListener('focus', look)
    return () => {
      isCurrent = false
      clearTimeout(timer)
      window.removeEventListener('focus', look)
      void unlisten.then((stop) => stop())
    }
  }, [path, loaded])

  return read?.path === path ? read : { info: null, error: null }
}
