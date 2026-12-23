import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { TriangleAlertIcon } from 'lucide-react'
import { focusDoc, keepMine, mergeBoth, saveAnyway, saveDoc, takeTheirs, textOfDoc, toggleComparing } from '../buffers'
import { useEditor } from '../store'
import type { DiskChange, TabRef } from '../types'
import { closeTab } from '../utils'

const Reason = ({ change }: { change: DiskChange }) => {
  const title = change.author?.title
  const isWaiting = change.saves > 0
  switch (change.kind) {
    case 'gone':
      return title === undefined ? (
        <Trans>This file was deleted. Its text is still here.</Trans>
      ) : (
        <Trans>“{title}” deleted this file. Its text is still here.</Trans>
      )
    case 'unreadable':
      return <Trans>The file on disk is no longer text. Saving replaces it.</Trans>
    case 'tooLarge':
      return <Trans>The file on disk is now too large to edit here. Your unsaved text is still in this tab.</Trans>
    case 'changed':
      if (title === undefined) {
        return isWaiting ? (
          <Trans>Not saved yet: this file changed on disk while you were editing it.</Trans>
        ) : (
          <Trans>This file changed on disk while you were editing it.</Trans>
        )
      }
      return isWaiting ? (
        <Trans>Not saved yet: “{title}” changed this file while you were editing it.</Trans>
      ) : (
        <Trans>“{title}” changed this file while you were editing it.</Trans>
      )
  }
}

export const DiskChangeBar = ({ groupId, tabId }: TabRef) => {
  const { t } = useLingui()
  const change = useEditor((state) => state.diskChanges[tabId])
  const isFocusedGroup = useEditor((state) => state.focusedGroupId === groupId)

  const saves = change?.saves ?? 0
  const firstRef = useRef<HTMLButtonElement>(null)
  const answeredRef = useRef(saves)

  // Only a save the user asked for moves the focus here; a change on disk alone never does.
  useEffect(() => {
    if (saves > answeredRef.current && isFocusedGroup) firstRef.current?.focus()
    answeredRef.current = saves
  }, [saves, isFocusedGroup])

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    focusDoc(tabId)
  }

  if (!change) return null

  return (
    <div
      role='group'
      aria-label={t`The file on disk is different`}
      onKeyDown={handleKeyDown}
      className='flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-sidebar px-3 py-1.5 text-xs text-muted-foreground'
    >
      <TriangleAlertIcon className='size-3.5 shrink-0 text-(--code-warning)' />
      <p role='status' className='min-w-40 flex-1'>
        <Reason change={change} />
      </p>
      <div className='flex flex-wrap items-center gap-1'>
        {change.kind === 'changed' ? (
          <>
            <Button
              ref={firstRef}
              size='xs'
              variant='outline'
              aria-pressed={change.isComparing}
              onClick={() => toggleComparing(tabId)}
            >
              {change.isComparing ? <Trans>Stop comparing</Trans> : <Trans>Compare</Trans>}
            </Button>
            {change.canMerge ? (
              <Button size='xs' variant='outline' onClick={() => mergeBoth(tabId)}>
                <Trans>Merge both</Trans>
              </Button>
            ) : null}
            <Button size='xs' variant='outline' onClick={() => takeTheirs(tabId)}>
              <Trans>Take theirs</Trans>
            </Button>
            <Button size='xs' variant='outline' onClick={() => keepMine(tabId)}>
              <Trans>Keep mine</Trans>
            </Button>
          </>
        ) : (
          <>
            {change.kind === 'tooLarge' ? (
              <Button
                ref={firstRef}
                size='xs'
                variant='outline'
                onClick={() => void copyToClipboard(textOfDoc(tabId), t`Text`)}
              >
                <Trans>Copy my text</Trans>
              </Button>
            ) : (
              <Button
                ref={firstRef}
                size='xs'
                variant='outline'
                onClick={() => void (change.kind === 'gone' ? saveDoc(tabId) : saveAnyway(tabId))}
              >
                {change.kind === 'gone' ? <Trans>Save it again</Trans> : <Trans>Save anyway</Trans>}
              </Button>
            )}
            <Button size='xs' variant='outline' onClick={() => closeTab({ groupId, tabId })}>
              <Trans>Close</Trans>
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
