import { CodeIcon, XIcon } from 'lucide-react'

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Kbd } from '@/components/ui/kbd'
import { fileIconSvg } from '@/features/files/utils'
import { cn } from '@/lib/utils'

import { useEditor } from '../store'
import { dropBuffer, saveFile } from '../utils'
import { CodeEditor } from './code-editor'

export const EditorPanel = () => {
  const tabs = useEditor((state) => state.tabs)
  const activePath = useEditor((state) => state.activePath)
  const dirty = useEditor((state) => state.dirty)
  const setActive = useEditor((state) => state.setActive)
  const closeTab = useEditor((state) => state.closeTab)

  const handleClose = async (path: string) => {
    if (dirty[path]) {
      const shouldSave = window.confirm('Save changes before closing?')
      if (shouldSave) await saveFile(path)
    }
    dropBuffer(path)
    closeTab(path)
  }

  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      {tabs.length > 0 ? (
        <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b bg-sidebar [scrollbar-width:none]">
          {tabs.map((tab) => (
            <div
              key={tab.path}
              title={tab.path}
              onMouseDown={(event) => {
                if (event.button === 1) void handleClose(tab.path)
              }}
              className={cn(
                'group flex shrink-0 cursor-default items-center gap-1.5 border-r pr-1 pl-3 text-muted-foreground',
                tab.path === activePath && 'bg-background text-foreground'
              )}
            >
              <button type="button" className="flex items-center gap-1.5" onClick={() => setActive(tab.path)}>
                <span
                  className="size-3.5 [&>svg]:size-3.5"
                  dangerouslySetInnerHTML={{ __html: fileIconSvg(tab.name) }}
                />
                {tab.name}
              </button>
              <button
                type="button"
                aria-label={`Close ${tab.name}`}
                onClick={() => void handleClose(tab.path)}
                className="flex size-5 items-center justify-center rounded hover:bg-accent"
              >
                {dirty[tab.path] ? (
                  <span className="size-2 rounded-full bg-foreground group-hover:hidden" />
                ) : null}
                <XIcon className={cn('size-3', dirty[tab.path] && 'hidden group-hover:block')} />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {activePath ? (
        <CodeEditor />
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CodeIcon />
            </EmptyMedia>
            <EmptyTitle>No file open</EmptyTitle>
            <EmptyDescription>
              <Kbd>⌘P</Kbd> to open a file
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  )
}
