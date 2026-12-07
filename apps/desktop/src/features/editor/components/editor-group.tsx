import { Trans, useLingui } from '@lingui/react/macro'
import { CodeIcon } from 'lucide-react'

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { useCommandKeys } from '@/features/shortcuts/store'

import { useEditor } from '../store'
import { CodeEditor } from './code-editor'
import { DiffEditor } from './diff-editor'
import { EditorTab } from './editor-tab'

type EditorGroupProps = { groupId: string }

export const EditorGroup = ({ groupId }: EditorGroupProps) => {
  const { t } = useLingui()
  const group = useEditor((state) => state.groups.find((item) => item.id === groupId))
  const isFocused = useEditor((state) => state.focusedGroupId === groupId)
  const focusGroup = useEditor((state) => state.focusGroup)
  const quickOpenKeys = useCommandKeys('editor.quickOpen')

  const handleFocus = () => {
    if (!isFocused) focusGroup(groupId)
  }

  if (!group) return null

  const activeTab = group.tabs.find((tab) => tab.id === group.activeId)
  return (
    <section
      aria-label={t`Editor group`}
      data-editor-group={groupId}
      onPointerDownCapture={handleFocus}
      onFocusCapture={handleFocus}
      className="flex h-full min-w-0 flex-col bg-background"
    >
      {group.tabs.length > 0 ? (
        <div
          data-tab-row={groupId}
          className="flex h-9 shrink-0 items-stretch overflow-x-auto bg-sidebar select-none [scrollbar-width:none]"
        >
          {group.tabs.map((tab) => (
            <EditorTab
              key={tab.id}
              groupId={groupId}
              tab={tab}
              isActive={tab.id === group.activeId}
              isGroupFocused={isFocused}
            />
          ))}
          <div className="min-w-4 flex-1 border-b" />
        </div>
      ) : null}
      {activeTab?.kind === 'diff' ? (
        <DiffEditor key={activeTab.id} groupId={groupId} tab={activeTab} />
      ) : activeTab ? (
        <CodeEditor groupId={groupId} path={activeTab.path} />
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CodeIcon />
            </EmptyMedia>
            <EmptyTitle>
              <Trans>No file open</Trans>
            </EmptyTitle>
            <EmptyDescription>
              {quickOpenKeys ? (
                <Trans>
                  <ComboKeys combo={quickOpenKeys} /> to open a file
                </Trans>
              ) : (
                <Trans>Open a file from the file tree</Trans>
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </section>
  )
}
