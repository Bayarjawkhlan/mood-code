import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { PanelToggles } from '@/features/shell/components/panel-toggles'
import { useToggleSpot } from '@/features/shell/utils'
import { ComboKeys } from '@/features/shortcuts/components/combo-keys'
import { useCommandKeys } from '@/features/shortcuts/store'
import { isIdeWindow } from '@/lib/window'
import { CodeIcon } from 'lucide-react'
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
  const isRightmost = useEditor((state) => state.groups.at(-1)?.id === groupId)
  const quickOpenKeys = useCommandKeys('editor.quickOpen')

  const toggleSpot = useToggleSpot()

  const sectionRef = useRef<HTMLElement>(null)

  const isEmpty = (group?.tabs.length ?? 0) === 0

  // Closing the last tab removes the focused editor; focus stays in the group so ⌘W still reaches it.
  useEffect(() => {
    if (isEmpty && isFocused && document.activeElement === document.body) sectionRef.current?.focus()
  }, [isEmpty, isFocused])

  const handleFocus = () => {
    if (!isFocused) focusGroup(groupId)
  }

  if (!group) return null

  const activeTab = group.tabs.find((tab) => tab.id === group.activeId)
  const hasToggles = !isIdeWindow && isRightmost && toggleSpot === 'editor'
  return (
    <section
      ref={sectionRef}
      tabIndex={isEmpty ? -1 : undefined}
      aria-label={t`Editor group`}
      data-editor-group={groupId}
      onPointerDownCapture={handleFocus}
      onFocusCapture={handleFocus}
      className='flex h-full min-w-0 flex-col bg-background outline-none'
    >
      {group.tabs.length > 0 || hasToggles ? (
        <div className='flex h-9 shrink-0 items-stretch bg-sidebar select-none'>
          {/* Tabs scroll under the toggles, which never move off the row. */}
          <div
            data-tab-row={groupId}
            className='flex min-w-0 flex-1 [scrollbar-width:none] items-stretch overflow-x-auto'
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
            <div className='min-w-4 flex-1 border-b' />
          </div>
          {hasToggles ? <PanelToggles className='border-b px-1.5' /> : null}
        </div>
      ) : null}
      {activeTab?.kind === 'diff' ? (
        <DiffEditor key={activeTab.id} groupId={groupId} tab={activeTab} />
      ) : activeTab ? (
        <CodeEditor groupId={groupId} path={activeTab.path} />
      ) : (
        <Empty className='flex-1'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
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
