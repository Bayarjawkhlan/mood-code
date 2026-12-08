import { plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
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
import type { EditorTab } from '@/features/editor/types'
import { saveUnsavedTabs, unsavedTabs } from '@/features/editor/utils'
import { ipc } from '@/lib/ipc'

const closeWindow = () =>
  ipc.windowDestroy().catch((error: unknown) => console.error('Could not close the IDE window', error))

export const CloseWindowGuard = () => {
  const { t } = useLingui()
  const [unsaved, setUnsaved] = useState<Array<EditorTab>>([])

  const saveRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const stop = ipc.onWindowCloseRequested((event) => {
      const tabs = unsavedTabs()
      if (tabs.length === 0) return
      event.preventDefault()
      setUnsaved(tabs)
    })
    return () => void stop.then((unlisten) => unlisten())
  }, [])

  // Radix focuses Cancel by default; Save is the expected default, as in macOS.
  const handleOpenAutoFocus = (event: Event) => {
    event.preventDefault()
    saveRef.current?.focus()
  }

  const handleOpenChange = (open: boolean) => {
    if (!open) setUnsaved([])
  }

  const handleDiscard = () => {
    setUnsaved([])
    void closeWindow()
  }

  const handleSave = async () => {
    setUnsaved([])
    if (await saveUnsavedTabs()) await closeWindow()
  }

  const single = unsaved.length === 1 ? unsaved[0] : undefined
  const singleName = single?.name ?? ''
  const unsavedCount = unsaved.length
  return (
    <AlertDialog open={unsaved.length > 0} onOpenChange={handleOpenChange}>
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
          <AlertDialogAction variant='outline' className='sm:mr-auto' onClick={handleDiscard}>
            {single ? <Trans>Don’t save</Trans> : <Trans>Don’t Save</Trans>}
          </AlertDialogAction>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction ref={saveRef} onClick={() => void handleSave()}>
            {single ? <Trans>Save</Trans> : <Trans>Save All</Trans>}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
