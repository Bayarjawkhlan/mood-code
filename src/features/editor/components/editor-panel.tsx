import { CodeIcon, XIcon } from 'lucide-react'

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { FileIcon } from '@/features/files/components/file-icon'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useCommandKeys } from '@/features/shortcuts/store'
import { cn } from '@/lib/utils'

import { useEditor } from '../store'
import type { EditorTab } from '../types'
import { closeEditorTab } from '../utils'
import { CodeEditor } from './code-editor'
import { DiffEditor } from './diff-editor'

const tabLabel = (tab: EditorTab) => (tab.kind === 'diff' ? `${tab.name} (diff)` : tab.name)

export const EditorPanel = () => {
  const tabs = useEditor((state) => state.tabs)
  const activeId = useEditor((state) => state.activeId)
  const dirty = useEditor((state) => state.dirty)
  const setActive = useEditor((state) => state.setActive)
  const quickOpenKeys = useCommandKeys('editor.quickOpen')

  const handleClose = (tab: EditorTab) => closeEditorTab(tab)

  const activeTab = tabs.find((tab) => tab.id === activeId)
  return (
    <div data-shortcut-context="editor" className="flex h-full min-w-0 flex-col bg-background">
      {tabs.length > 0 ? (
        <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b bg-sidebar [scrollbar-width:none]">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              title={tab.kind === 'diff' ? `${tab.path} (changes since HEAD)` : tab.path}
              onMouseDown={(event) => {
                if (event.button === 1) handleClose(tab)
              }}
              className={cn(
                'group flex shrink-0 cursor-default items-center gap-1.5 border-r pr-1 pl-3 text-muted-foreground',
                tab.id === activeId && 'bg-background text-foreground'
              )}
            >
              <button type="button" className="flex items-center gap-1.5" onClick={() => setActive(tab.id)}>
                <FileIcon name={tab.name} className="size-3.5" />
                {tabLabel(tab)}
              </button>
              <IconTooltip label="Close tab" command="editor.closeTab">
                <button
                  type="button"
                  aria-label={`Close ${tabLabel(tab)}`}
                  onClick={() => handleClose(tab)}
                  className="flex size-5 items-center justify-center rounded hover:bg-accent"
                >
                  {dirty[tab.id] ? <span className="size-2 rounded-full bg-foreground group-hover:hidden" /> : null}
                  <XIcon className={cn('size-3', dirty[tab.id] && 'hidden group-hover:block')} />
                </button>
              </IconTooltip>
            </div>
          ))}
        </div>
      ) : null}
      {activeTab?.kind === 'diff' ? (
        <DiffEditor key={activeTab.id} tab={activeTab} />
      ) : activeTab ? (
        <CodeEditor />
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CodeIcon />
            </EmptyMedia>
            <EmptyTitle>No file open</EmptyTitle>
            <EmptyDescription>
              {quickOpenKeys ? (
                <>
                  <ComboKeys combo={quickOpenKeys} /> to open a file
                </>
              ) : (
                'Open a file from the file tree'
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  )
}
