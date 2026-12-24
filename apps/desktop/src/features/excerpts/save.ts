import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { saveDoc } from '@/features/editor/buffers'
import { useEditor } from '@/features/editor/store'
import { baseName } from '@/features/files/paths'

// Each save may start a formatter of its own.
const WRITERS = 4

export const saveFiles = async (files: ReadonlyArray<string>) => {
  const isUnsaved = (path: string) => useEditor.getState().dirty[path] === true
  const waiting = files.filter(isUnsaved)
  const asked = [...waiting]
  const work = async () => {
    for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) await saveDoc(path)
  }
  await Promise.all(Array.from({ length: WRITERS }, work))
  const { diskChanges } = useEditor.getState()
  const left = asked.filter((path) => isUnsaved(path) && diskChanges[path] !== undefined)
  if (left.length === 0) return
  const names = left.map(baseName).join(', ')
  toast.warning(t`Not saved, because it changed on disk: ${names}`, {
    description: t`Open the file to choose which text to keep.`
  })
}
