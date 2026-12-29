import { useEffect, useState } from 'react'
import { UnkeptDialog } from '@/features/editor/components/unkept-dialog'
import { dropDrafts, flushBeforeClosing, flushEditor, unkeptTabs } from '@/features/editor/session'
import type { EditorTab } from '@/features/editor/types'
import { saveTabs, unsavedTabs } from '@/features/editor/utils'
import { useSettings } from '@/features/settings/store'
import { leaveCovers } from '@/features/shell/covers'
import { releaseInUse } from '@/features/worktrees/in-use'
import { ipc } from '@/lib/ipc'

const tabsToAskAbout = () => (useSettings.getState().askBeforeClosing ? unsavedTabs() : unkeptTabs())

const closeWindow = () =>
  ipc.windowDestroy().catch((error: unknown) => console.error('Could not close the IDE window', error))

const leave = async () => {
  await flushBeforeClosing()
  await releaseInUse()
}

export const CloseWindowGuard = () => {
  const [unsaved, setUnsaved] = useState<Array<EditorTab>>([])

  useEffect(() => {
    const stop = ipc.onWindowCloseRequested(async (event) => {
      await flushEditor()
      const tabs = tabsToAskAbout()
      if (tabs.length > 0) {
        event.preventDefault()
        leaveCovers()
        setUnsaved(tabs)
        return
      }
      await leave()
    })
    return () => void stop.then((unlisten) => unlisten())
  }, [])

  const handleDiscard = async () => {
    setUnsaved([])
    await dropDrafts(unsaved.map((tab) => tab.id))
    await leave()
    await closeWindow()
  }

  const handleSave = async () => {
    setUnsaved([])
    if (!(await saveTabs(unsavedTabs()))) return
    // The user may have typed in another file while these were written.
    await flushEditor()
    const typed = tabsToAskAbout()
    if (typed.length > 0) {
      setUnsaved(typed)
      return
    }
    await leave()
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
