import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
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
import type { EditorTab } from '../types'

type UnkeptDialogProps = {
  tabs: ReadonlyArray<EditorTab>
  onCancel: () => void
  onDiscard: () => void
  onSave: () => void
}

export const UnkeptDialog = ({ tabs, onCancel, onDiscard, onSave }: UnkeptDialogProps) => {
  const { t } = useLingui()

  const saveRef = useRef<HTMLButtonElement>(null)

  // Radix focuses Cancel by default; Save is the expected default, as in macOS.
  const handleOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    saveRef.current?.focus()
  }

  const handleOpenChange = (open: boolean) => {
    if (!open) onCancel()
  }

  const single = tabs.length === 1 ? tabs[0] : undefined
  const singleName = single?.name ?? ''
  const unsavedCount = tabs.length
  return (
    <AlertDialog open={tabs.length > 0} onOpenChange={handleOpenChange}>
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
        <AlertDialogFooter>
          <AlertDialogAction variant='outline' className='sm:mr-auto' onClick={onDiscard}>
            {single ? <Trans>Don’t save</Trans> : <Trans>Don’t Save</Trans>}
          </AlertDialogAction>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction ref={saveRef} onClick={onSave}>
            {single ? <Trans>Save</Trans> : <Trans>Save All</Trans>}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
