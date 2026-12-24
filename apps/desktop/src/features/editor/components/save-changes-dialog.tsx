import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import type { MouseEvent } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { FileIcon } from '@/features/files/components/file-icon'
import { useEditor } from '../store'
import { discardAndClose, saveAndClose, tabLabel, tabTooltip } from '../utils'

export const SaveChangesDialog = () => {
  const { t } = useLingui()
  const closing = useEditor((state) => state.closing)
  const setClosing = useEditor((state) => state.setClosing)

  const saveRef = useRef<HTMLButtonElement>(null)

  // Radix focuses Cancel by default; Save is the expected default, as in macOS.
  const handleOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    saveRef.current?.focus()
  }

  const handleOpenChange = (open: boolean) => {
    if (!open) setClosing(null)
  }

  // The next question may follow at once, and the dialog closing itself would take it away.
  const handleDiscard = (event: MouseEvent) => {
    event.preventDefault()
    if (closing) discardAndClose(closing)
  }

  const handleSave = (event: MouseEvent) => {
    event.preventDefault()
    if (closing) void saveAndClose(closing)
  }

  const unsaved = closing?.unsaved ?? []
  const single = unsaved.length === 1 ? unsaved[0] : undefined
  const singleName = single?.name ?? ''
  const unsavedCount = unsaved.length
  return (
    <AlertDialog open={closing !== null} onOpenChange={handleOpenChange}>
      <AlertDialogContent className='data-[size=default]:sm:max-w-md' onOpenAutoFocus={handleOpenAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {single
              ? t`Save changes to ${singleName}?`
              : plural(unsavedCount, { one: 'Save changes to # file?', other: 'Save changes to # files?' })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>Your changes are lost if you don’t save them.</Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {single ? null : (
          <ul className='flex max-h-48 flex-col gap-1 overflow-y-auto text-sm'>
            {unsaved.map((tab) => (
              <li key={tab.id} className='flex min-w-0 items-center gap-1.5' title={tabTooltip(tab)}>
                <FileIcon name={tab.name} className='size-3.5 shrink-0' />
                <span className='truncate'>{tabLabel(tab)}</span>
                <span className='truncate text-xs text-muted-foreground'>{tabTooltip(tab)}</span>
              </li>
            ))}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogAction variant='outline' className='sm:mr-auto' onClick={handleDiscard}>
            {single ? <Trans>Don’t save</Trans> : <Trans>Don’t Save</Trans>}
          </AlertDialogAction>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction ref={saveRef} onClick={handleSave}>
            {single ? <Trans>Save</Trans> : <Trans>Save All</Trans>}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
