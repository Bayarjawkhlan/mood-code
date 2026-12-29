import { useEffect, useState } from 'react'
import { leaveCovers } from '@/features/shell/covers'
import { ipc } from '@/lib/ipc'
import { dropDrafts, flushEditor, unkeptTabs } from '../session'
import type { DocumentTab } from '../types'
import { saveTabs } from '../utils'
import { UnkeptDialog } from './unkept-dialog'

const leave = () => ipc.editorLeave().catch((error: unknown) => console.error('Could not go on with the quit', error))

export const QuitGuard = () => {
  const [tabs, setTabs] = useState<Array<DocumentTab>>([])

  useEffect(() => {
    const stop = ipc.onEditorUnkept(() => {
      leaveCovers()
      setTabs(unkeptTabs())
    })
    return () => void stop.then((unlisten) => unlisten())
  }, [])

  const handleDiscard = async () => {
    setTabs([])
    await dropDrafts(tabs.map((tab) => tab.id))
    await leave()
  }

  const handleSave = async () => {
    setTabs([])
    if (!(await saveTabs(tabs))) return
    // The user may have typed in another file while these were written.
    await flushEditor()
    const typed = unkeptTabs()
    if (typed.length > 0) setTabs(typed)
    else await leave()
  }

  return (
    <UnkeptDialog
      tabs={tabs}
      onCancel={() => setTabs([])}
      onDiscard={() => void handleDiscard()}
      onSave={() => void handleSave()}
    />
  )
}
