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

import { useEditor } from '../store'
import { discardTab, saveAndCloseTab } from '../utils'

export const SaveChangesDialog = () => {
  const tab = useEditor((state) => state.tabs.find((item) => item.id === state.closingId) ?? null)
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
    if (tab) discardTab(tab)
  }

  const handleSave = () => {
    if (tab) void saveAndCloseTab(tab)
  }

  return (
    <AlertDialog open={tab !== null} onOpenChange={handleOpenChange}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-md" onOpenAutoFocus={handleOpenAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Save changes to {tab?.name ?? ''}?</AlertDialogTitle>
          <AlertDialogDescription>Your changes are lost if you don’t save them.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction variant="outline" className="sm:mr-auto" onClick={handleDiscard}>
            Don’t save
          </AlertDialogAction>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction ref={saveRef} onClick={handleSave}>
            Save
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
