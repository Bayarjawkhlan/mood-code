import { useEffect, useState } from 'react'
import { useSettings } from '@/features/settings/store'
import { loadBuffer, onDocChange, textOfDoc } from './buffers'

type DocumentText = { path: string; text: string | null; error: string | null }

const READ_DELAY_MS = 150

// The text as the editor has it, with what is not saved yet. It keeps up although no editor shows the file.
export const useDocumentText = (groupId: string, path: string): Pick<DocumentText, 'text' | 'error'> => {
  const [read, setRead] = useState<DocumentText | null>(null)

  useEffect(() => {
    let isCurrent = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const show = () => {
      if (isCurrent) setRead({ path, text: textOfDoc(path), error: null })
    }
    const { editorFontSize, editorWordWrap } = useSettings.getState()
    loadBuffer(path, groupId, editorFontSize, editorWordWrap).then(
      (slot) => {
        if (slot) show()
      },
      (error: unknown) => {
        if (isCurrent) setRead({ path, text: null, error: error instanceof Error ? error.message : String(error) })
      }
    )
    const stop = onDocChange((changed) => {
      if (changed !== path) return
      clearTimeout(timer)
      timer = setTimeout(show, READ_DELAY_MS)
    })
    return () => {
      isCurrent = false
      clearTimeout(timer)
      stop()
    }
  }, [groupId, path])

  return read?.path === path ? read : { text: null, error: null }
}
