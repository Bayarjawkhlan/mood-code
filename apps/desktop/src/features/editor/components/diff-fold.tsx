import { Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import { startsClosed } from '../generated'

type DiffFoldProps = {
  // Where `path` is checked against .gitattributes; null when the project is not on this computer.
  root: string | null
  path: string
  lines: number
  // Text found inside opens it, and the keyboard stays in the find field.
  isRevealed?: boolean
  children: ReactNode
}

// Give it a `key` per file: what the user opened stays open for that file only.
export const DiffFold = ({ root, path, lines, isRevealed = false, children }: DiffFoldProps) => {
  const mode = useSettings((state) => state.diffFilesStart)
  const openedRef = useRef<HTMLSpanElement>(null)
  const [isOpened, setIsOpened] = useState(false)
  const [wasRevealed, setWasRevealed] = useState(isRevealed)
  const [isMarked, setIsMarked] = useState<boolean | null>(null)

  if (isRevealed && !wasRevealed) setWasRevealed(true)

  const closed = startsClosed(mode, path, lines)
  const asks = closed === 'ask' && root !== null

  useEffect(() => {
    if (!asks || root === null) return
    let isCurrent = true
    ipc
      .gitGeneratedFiles(root, [path])
      .then((marked) => {
        if (isCurrent) setIsMarked(marked.length > 0)
      })
      .catch(() => {
        if (isCurrent) setIsMarked(false)
      })
    return () => {
      isCurrent = false
    }
  }, [asks, root, path])

  // The button that opened it is gone, and the keyboard would start again at the top of the window.
  useEffect(() => {
    if (isOpened) openedRef.current?.focus({ preventScroll: true })
  }, [isOpened])

  const name = path.split('/').at(-1) ?? path
  if (isOpened || wasRevealed) {
    return (
      <>
        <span ref={openedRef} tabIndex={-1} className='sr-only'>
          {name}
        </span>
        {children}
      </>
    )
  }
  if (asks && isMarked === null) return null
  if (!(closed === true || (asks && isMarked === true))) return children

  return (
    <div className='flex items-center gap-3 p-3 text-[12.5px] text-muted-foreground'>
      <span className='min-w-0 flex-1 truncate'>
        {mode === 'closed' ? (
          <Trans>Changes in {name} are closed.</Trans>
        ) : (
          <Trans>{name} is generated or long, so it starts closed.</Trans>
        )}
      </span>
      <Button size='sm' variant='secondary' onClick={() => setIsOpened(true)}>
        <Trans>Show changes</Trans>
      </Button>
    </div>
  )
}
