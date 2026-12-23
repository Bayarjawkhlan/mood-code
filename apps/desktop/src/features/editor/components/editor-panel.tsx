import { Fragment, useEffect } from 'react'
import { useGroupRef } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { onFilesChanged } from '@/features/environments/utils'
import { CompareDialog } from '@/features/git-editor/components/compare-dialog'
import { syncOpenBuffers, syncPaths } from '../buffers'
import { useEditor } from '../store'
import { EditorGroup } from './editor-group'
import { TabDragLayer } from './tab-drag-layer'

const MIN_GROUP_WIDTH = 160

export const EditorPanel = () => {
  const groupIdsKey = useEditor((state) => state.groups.map((group) => group.id).join())

  const panelGroupRef = useGroupRef()

  useEffect(() => {
    const unlisten = onFilesChanged(syncPaths)
    // While the panel was closed nobody listened.
    syncOpenBuffers()
    window.addEventListener('focus', syncOpenBuffers)
    return () => {
      void unlisten.then((stop) => stop())
      window.removeEventListener('focus', syncOpenBuffers)
    }
  }, [])

  // The library keeps the size of a panel it already knows, so a group added or removed needs an even layout pushed;
  // panels register after this commit and setLayout throws for ids the group doesn't hold yet, so wait for them.
  useEffect(() => {
    const ids = groupIdsKey.split(',')
    let frame = 0
    let tries = 0
    const push = () => {
      const panelGroup = panelGroupRef.current
      if (!panelGroup) return
      const known = Object.keys(panelGroup.getLayout())
      if (known.length === ids.length && ids.every((id) => known.includes(id))) {
        panelGroup.setLayout(Object.fromEntries(ids.map((id) => [id, 100 / ids.length])))
      } else if (++tries < 60) {
        frame = requestAnimationFrame(push)
      }
    }
    push()
    return () => cancelAnimationFrame(frame)
  }, [groupIdsKey, panelGroupRef])

  const groupIds = groupIdsKey.split(',')
  return (
    <div data-shortcut-context='editor' data-editor-panel className='flex h-full min-w-0 flex-col bg-background'>
      <ResizablePanelGroup orientation='horizontal' groupRef={panelGroupRef} className='min-h-0 flex-1'>
        {groupIds.map((id, index) => (
          <Fragment key={id}>
            {index > 0 ? <ResizableHandle /> : null}
            <ResizablePanel id={id} minSize={MIN_GROUP_WIDTH}>
              <EditorGroup groupId={id} />
            </ResizablePanel>
          </Fragment>
        ))}
      </ResizablePanelGroup>
      <TabDragLayer />
      <CompareDialog />
    </div>
  )
}
