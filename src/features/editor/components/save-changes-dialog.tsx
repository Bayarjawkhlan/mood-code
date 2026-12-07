import { useRef } from 'react'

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

  const handleDiscard = () => {
    if (closing) discardAndClose(closing)
  }

  const handleSave = () => {
    if (closing) void saveAndClose(closing)
  }

  const unsaved = closing?.unsaved ?? []
  const single = unsaved.length === 1 ? unsaved[0] : undefined
  return (
    <AlertDialog open={closing !== null} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-md" onOpenAutoFocus={handleOpenAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {single ? `Save changes to ${single.name}?` : `Save changes to ${unsaved.length} files?`}
          </AlertDialogTitle>
          <AlertDialogDescription>Your changes are lost if you don’t save them.</AlertDialogDescription>
        </AlertDialogHeader>
        {single ? null : (
          <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
            {unsaved.map((tab) => (
              <li key={tab.id} className="flex min-w-0 items-center gap-1.5" title={tabTooltip(tab)}>
                <FileIcon name={tab.name} className="size-3.5 shrink-0" />
                <span className="truncate">{tabLabel(tab)}</span>
                <span className="truncate text-xs text-muted-foreground">{tabTooltip(tab)}</span>
              </li>
            ))}
          </ul>
        )}
        <AlertDialogFooter>
          <AlertDialogAction variant="outline" className="sm:mr-auto" onClick={handleDiscard}>
            {single ? 'Don’t save' : 'Don’t Save'}
          </AlertDialogAction>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction ref={saveRef} onClick={handleSave}>
            {single ? 'Save' : 'Save All'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
