import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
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
import { PanelToggles } from '@/features/shell/components/panel-toggles'
import { useLayout } from '@/features/shell/store'
import { useToggleSpot } from '@/features/shell/utils'
import { keys } from '@/features/shortcuts/utils'
import { useActiveLocation } from '@/features/workspace/utils'
import { isIdeWindow } from '@/lib/window'
import { Columns2Icon, EraserIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { DEFAULT_TERMINAL_FONT_SIZE, MAX_PANES_PER_TAB } from '../constants'
import { useTerminals } from '../store'
import {
  askToClose,
  clearPane,
  confirmClose,
  focusActivePane,
  newTerminal,
  setTerminalFontSize,
  splitTerminal,
  terminalTitles
} from '../utils'
import { TerminalTab } from './terminal-tab'
import { TerminalView } from './terminal-view'

const PaneSlot = ({ index, children }: { index: number; children: ReactNode }) => (
  <>
    {index > 0 ? <ResizableHandle /> : null}
    <ResizablePanel minSize={120}>{children}</ResizablePanel>
  </>
)

export const TerminalPanel = () => {
  const { t } = useLingui()
  const allTabs = useTerminals((state) => state.tabs)
  const activeTabId = useTerminals((state) => state.activeTabId)
  const setActiveTab = useTerminals((state) => state.setActiveTab)
  const showKey = useTerminals((state) => state.showKey)
  const confirming = useTerminals((state) => state.confirmClose)
  const setConfirming = useTerminals((state) => state.setConfirmClose)
  const toggleTerminal = useLayout((state) => state.toggleTerminal)
  const setTerminalOpen = useLayout((state) => state.setTerminalOpen)
  const fontSize = useSettings((state) => state.terminalFontSize) ?? DEFAULT_TERMINAL_FONT_SIZE

  const location = useActiveLocation()
  const toggleSpot = useToggleSpot()
  const key = location?.key ?? null
  const cwd = location?.root ?? null
  const shownRef = useRef<{ key: string | null; count: number } | null>(null)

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

  const handleSelectTab = (tabId: string) => {
    setActiveTab(tabId)
    focusActivePane()
  }

  const handleSplitTab = (tabId: string) => {
    setActiveTab(tabId)
    splitTerminal(tabId, cwd)
  }

  const titles = terminalTitles(allTabs)
  const confirmingTab = allTabs.find((tab) =>
    confirming?.kind === 'tab' ? tab.id === confirming.id : confirming && tab.paneIds.includes(confirming.id)
  )
  const confirmingTitle = confirmingTab ? titles.get(confirmingTab.id) : undefined
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null
  const folderName = location?.name ?? t`this folder`
  const isSplit = (activeTab?.paneIds.length ?? 0) > 1
  return (
    <section data-terminal-panel aria-label={t`Terminal`} className='flex h-full min-h-0 flex-col bg-background'>
      <div className='flex h-9 shrink-0 items-stretch border-b bg-sidebar'>
        <div
          role='tablist'
          aria-label={t`Terminals`}
          className='flex min-w-0 flex-1 [scrollbar-width:none] items-stretch overflow-x-auto'
        >
          {tabs.map((tab) => (
            <TerminalTab
              key={tab.id}
              tab={tab}
              projectKey={key}
              root={cwd}
              title={titles.get(tab.id) ?? t`Terminal`}
              isActive={tab.id === activeTabId}
              onSelect={() => handleSelectTab(tab.id)}
              onSplit={() => handleSplitTab(tab.id)}
              onClose={() => askToClose({ kind: 'tab', id: tab.id })}
            />
          ))}
        </div>
        <div className='flex shrink-0 items-center gap-0.5 px-1'>
          <BarButton label={t`New terminal`} command='terminal.new' onClick={() => newTerminal(cwd)}>
            <PlusIcon />
          </BarButton>
          <BarButton
            label={t`Split terminal`}
            command='terminal.split'
            disabled={!activeTab || activeTab.paneIds.length >= MAX_PANES_PER_TAB}
            onClick={() => activeTab && splitTerminal(activeTab.id, cwd)}
          >
            <Columns2Icon />
          </BarButton>
          <BarButton
            label={t`Clear terminal`}
            combo={keys('Meta+KeyK')}
            disabled={!activeTab}
            onClick={() => activeTab && clearPane(activeTab.activePaneId)}
          >
            <EraserIcon />
          </BarButton>
          <BarButton
            label={t`Kill terminal`}
            command='terminal.kill'
            disabled={!activeTab}
            onClick={() => activeTab && askToClose({ kind: 'pane', id: activeTab.activePaneId })}
          >
            <Trash2Icon />
          </BarButton>
          <BarButton label={t`Hide terminal`} command='view.toggleTerminal' onClick={toggleTerminal}>
            <XIcon />
          </BarButton>
          {!isIdeWindow && toggleSpot === 'bottomPanel' ? <PanelToggles className='ml-1 border-l pl-1' /> : null}
        </div>
      </div>
      {activeTab ? (
        isSplit ? (
          <ResizablePanelGroup key={activeTab.id} orientation='horizontal' className='min-h-0 flex-1'>
            {activeTab.paneIds.map((paneId, index) => (
              <PaneSlot key={paneId} index={index}>
                <TerminalView tabId={activeTab.id} paneId={paneId} isSplit />
              </PaneSlot>
            ))}
          </ResizablePanelGroup>
        ) : (
          <div className='min-h-0 flex-1'>
            <TerminalView
              key={activeTab.activePaneId}
              tabId={activeTab.id}
              paneId={activeTab.activePaneId}
              isSplit={false}
            />
          </div>
        )
      ) : tabCount === 0 ? (
        <div className='flex min-h-0 flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground'>
          <p>
            <Trans>No terminal in {folderName} yet.</Trans>
          </p>
          <Button variant='secondary' size='sm' onClick={() => newTerminal(cwd)}>
            <PlusIcon />
            <Trans>New terminal</Trans>
          </Button>
        </div>
      ) : null}
      <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent size='sm'>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmingTitle ? t`Close ${confirmingTitle}?` : t`Close this terminal?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>A command is still running in it and will be stopped.</Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <AlertDialogAction variant='destructive' onClick={confirmClose}>
              <Trans>Close</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
