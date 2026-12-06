import { Columns2Icon, EraserIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react'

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
import { Button } from '@/components/ui/button'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { useSettings } from '@/features/settings/store'
import { BarButton } from '@/features/shell/components/bar-button'
import { useLayout } from '@/features/shell/store'
import { useActiveLocation } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { DEFAULT_TERMINAL_FONT_SIZE, MAX_PANES_PER_TAB } from '../constants'
import { useTerminals } from '../store'
import type { TerminalTab } from '../types'
import {
  clearPane,
  closeTab,
  focusActivePane,
  isPaneBusy,
  isTabBusy,
  newTerminal,
  removePane,
  setTerminalFontSize,
  splitTerminal
} from '../utils'
import { TerminalView } from './terminal-view'

type CloseTarget = { kind: 'tab' | 'pane'; id: string }

const closeTarget = (target: CloseTarget) => (target.kind === 'tab' ? closeTab(target.id) : removePane(target.id))

type TabButtonProps = {
  tab: TerminalTab
  isActive: boolean
  onSelect: () => void
  onClose: () => void
}

const TabButton = ({ tab, isActive, onSelect, onClose }: TabButtonProps) => {
  const renameTab = useTerminals((state) => state.renameTab)

  const [isRenaming, setIsRenaming] = useState(false)

  const handleCommit = (value: string) => {
    const title = value.trim()
    if (title) renameTab(tab.id, title)
    setIsRenaming(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') handleCommit(event.currentTarget.value)
    else if (event.key === 'Escape') setIsRenaming(false)
  }

  return (
    <div
      className={cn(
        'group flex shrink-0 items-center gap-1 border-r pr-1 pl-3 text-muted-foreground',
        isActive && 'bg-background text-foreground'
      )}
    >
      {isRenaming ? (
        <input
          aria-label="Terminal name"
          defaultValue={tab.title}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => handleCommit(event.currentTarget.value)}
          onKeyDown={handleKeyDown}
          className="h-6 w-28 rounded border bg-input-background px-1.5 text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      ) : (
        <button
          type="button"
          role="tab"
          aria-selected={isActive}
          title="Double-click to rename"
          onClick={onSelect}
          onDoubleClick={() => setIsRenaming(true)}
          className="flex h-6 items-center gap-1.5 rounded px-0.5 outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {tab.title}
          {tab.paneIds.length > 1 ? <Columns2Icon aria-label="split" className="size-3" /> : null}
        </button>
      )}
      <button
        type="button"
        aria-label={`Close ${tab.title}`}
        onClick={onClose}
        className="flex size-5 items-center justify-center rounded outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
      >
        <XIcon className="size-3" />
      </button>
    </div>
  )
}

const PaneSlot = ({ index, children }: { index: number; children: ReactNode }) => (
  <>
    {index > 0 ? <ResizableHandle /> : null}
    <ResizablePanel minSize={120}>{children}</ResizablePanel>
  </>
)

export const TerminalPanel = () => {
  const allTabs = useTerminals((state) => state.tabs)
  const activeTabId = useTerminals((state) => state.activeTabId)
  const setActiveTab = useTerminals((state) => state.setActiveTab)
  const showKey = useTerminals((state) => state.showKey)
  const toggleTerminal = useLayout((state) => state.toggleTerminal)
  const setTerminalOpen = useLayout((state) => state.setTerminalOpen)
  const fontSize = useSettings((state) => state.terminalFontSize) ?? DEFAULT_TERMINAL_FONT_SIZE

  const location = useActiveLocation()
  const key = location?.key ?? null
  const cwd = location?.root ?? null
  const shownRef = useRef<{ key: string | null; count: number } | null>(null)
  const [confirming, setConfirming] = useState<CloseTarget | null>(null)

  const tabs = allTabs.filter((tab) => tab.cwdKey === key)
  const tabCount = tabs.length

  // Opening starts a shell when the project has none; switching projects only swaps the set, since a new shell would
  // take focus from wherever the user clicked. Killing the project's last shell closes the panel.
  useEffect(() => {
    showKey(key)
    const shown = shownRef.current
    const count = useTerminals.getState().tabs.filter((tab) => tab.cwdKey === key).length
    shownRef.current = { key, count }
    if (count > 0) return
    if (shown === null) newTerminal(cwd)
    else if (shown.key === key && shown.count > 0) setTerminalOpen(false)
  }, [key, cwd, tabCount, showKey, setTerminalOpen])

  useEffect(() => {
    setTerminalFontSize(fontSize)
  }, [fontSize])

  const handleClose = (target: CloseTarget) => {
    const isBusy = target.kind === 'tab' ? isTabBusy(target.id) : isPaneBusy(target.id)
    if (isBusy && useSettings.getState().confirmCloseTerminal) setConfirming(target)
    else closeTarget(target)
  }

  const handleConfirmClose = () => {
    if (confirming) closeTarget(confirming)
    setConfirming(null)
  }

  const handleSelectTab = (tabId: string) => {
    setActiveTab(tabId)
    focusActivePane()
  }

  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null
  const isSplit = (activeTab?.paneIds.length ?? 0) > 1
  return (
    <section data-terminal-panel aria-label="Terminal" className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-9 shrink-0 items-stretch border-b bg-sidebar">
        <div
          role="tablist"
          aria-label="Terminals"
          className="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none]"
        >
          {tabs.map((tab) => (
            <TabButton
              key={tab.id}
              tab={tab}
              isActive={tab.id === activeTabId}
              onSelect={() => handleSelectTab(tab.id)}
              onClose={() => handleClose({ kind: 'tab', id: tab.id })}
            />
          ))}
        </div>
        <div className="flex shrink-0 items-center gap-0.5 px-1">
          <BarButton label="New terminal" onClick={() => newTerminal(cwd)}>
            <PlusIcon />
          </BarButton>
          <BarButton
            label="Split terminal"
            disabled={!activeTab || activeTab.paneIds.length >= MAX_PANES_PER_TAB}
            onClick={() => activeTab && splitTerminal(activeTab.id, cwd)}
          >
            <Columns2Icon />
          </BarButton>
          <BarButton
            label="Clear terminal"
            shortcut="⌘K"
            disabled={!activeTab}
            onClick={() => activeTab && clearPane(activeTab.activePaneId)}
          >
            <EraserIcon />
          </BarButton>
          <BarButton
            label="Kill terminal"
            disabled={!activeTab}
            onClick={() => activeTab && handleClose({ kind: 'pane', id: activeTab.activePaneId })}
          >
            <Trash2Icon />
          </BarButton>
          <BarButton label="Hide terminal" command="view.toggleTerminal" onClick={toggleTerminal}>
            <XIcon />
          </BarButton>
        </div>
      </div>
      {activeTab ? (
        isSplit ? (
          <ResizablePanelGroup key={activeTab.id} orientation="horizontal" className="min-h-0 flex-1">
            {activeTab.paneIds.map((paneId, index) => (
              <PaneSlot key={paneId} index={index}>
                <TerminalView tabId={activeTab.id} paneId={paneId} isSplit />
              </PaneSlot>
            ))}
          </ResizablePanelGroup>
        ) : (
          <div className="min-h-0 flex-1">
            <TerminalView
              key={activeTab.activePaneId}
              tabId={activeTab.id}
              paneId={activeTab.activePaneId}
              isSplit={false}
            />
          </div>
        )
      ) : tabCount === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
          <p>No terminal in {location?.name ?? 'this folder'} yet.</p>
          <Button variant="secondary" size="sm" onClick={() => newTerminal(cwd)}>
            <PlusIcon />
            New terminal
          </Button>
        </div>
      ) : null}
      <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Close this terminal?</AlertDialogTitle>
            <AlertDialogDescription>A command is still running in it and will be stopped.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleConfirmClose}>
              Close
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
