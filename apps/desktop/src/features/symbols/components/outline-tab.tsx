import { Trans } from '@lingui/react/macro'
import { useDeferredValue } from 'react'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useEditor } from '@/features/editor/store'
import { baseName } from '@/features/files/paths'
import { useCursorSymbols } from '../cursor'
import { OutlineList } from './outline-list'

export const OutlineTab = () => {
  const groupId = useEditor((state) => state.focusedGroupId)
  const path = useEditor((state) => state.activePath)
  const now = useCursorSymbols(groupId, path)
  // Typing must not wait for the list, which changes with every key.
  const file = useDeferredValue(now.file)
  const pos = useDeferredValue(now.pos)

  if (path !== null && now.file && file && file.symbols.length > 0)
    return <OutlineList path={path} file={file} pos={pos} />

  const name = path === null ? '' : baseName(path)
  return (
    <Empty className='flex-1 justify-start gap-2 p-4 pt-8'>
      <EmptyHeader>
        <EmptyTitle className='text-[13px]'>
          {path === null ? <Trans>No file open</Trans> : <Trans>No outline</Trans>}
        </EmptyTitle>
        <EmptyDescription className='text-[12px]'>
          {path === null ? (
            <Trans>Open a file to see its classes, functions and headings here.</Trans>
          ) : (
            <Trans>Nothing in {name} can be listed here.</Trans>
          )}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
