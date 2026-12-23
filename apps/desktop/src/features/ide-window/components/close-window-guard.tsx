import { useEffect, useState } from 'react'
import { UnkeptDialog } from '@/features/editor/components/unkept-dialog'
import { dropDrafts, flushBeforeClosing, flushEditor, unkeptTabs } from '@/features/editor/session'
import type { EditorTab } from '@/features/editor/types'
import { saveTabs, unsavedTabs } from '@/features/editor/utils'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'

const closeWindow = () =>
  ipc.windowDestroy().catch((error: unknown) => console.error('Could not close the IDE window', error))

export const CloseWindowGuard = () => {
  const [unsaved, setUnsaved] = useState<Array<EditorTab>>([])

  useEffect(() => {
    const stop = ipc.onWindowCloseRequested(async (event) => {
      await flushEditor()
      const tabs = useSettings.getState().askBeforeClosing ? unsavedTabs() : unkeptTabs()
      if (tabs.length > 0) {
        event.preventDefault()
        setUnsaved(tabs)
        return
      }
      await flushBeforeClosing()
    })
    return () => void stop.then((unlisten) => unlisten())
  }, [])

  const handleDiscard = async () => {
    setUnsaved([])
    await dropDrafts(unsaved.map((tab) => tab.id))
    await flushBeforeClosing()
    await closeWindow()
  }

  const handleSave = async () => {
    setUnsaved([])
    if (!(await saveTabs(unsavedTabs()))) return
    await flushBeforeClosing()
    await closeWindow()
  }

  return (
    <UnkeptDialog
      tabs={unsaved}
      onCancel={() => setUnsaved([])}
      onDiscard={() => void handleDiscard()}
      onSave={() => void handleSave()}
    />
  )
}
