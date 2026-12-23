import { useStatus } from '@/features/editor/status'
import { useSymbols } from './store'
import { offsetAt } from './utils'

export const useCursorSymbols = (groupId: string, path: string | null) => {
  const file = useSymbols((state) => (path === null ? undefined : state.byPath[path]))
  const line = useStatus((state) => state.cursors[groupId]?.line ?? 1)
  const column = useStatus((state) => state.cursors[groupId]?.column ?? 1)

  return { file, pos: file ? offsetAt(file.doc, line, column - 1) : 0 }
}
