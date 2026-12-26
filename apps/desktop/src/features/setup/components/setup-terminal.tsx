import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import { TerminalView } from '@/features/terminal/components/terminal-view'
import { useTerminals } from '@/features/terminal/store'
import { terminalTitles } from '@/features/terminal/utils'
import { cn } from '@/lib/utils'
import { ChevronDownIcon } from 'lucide-react'
import { useSetup } from '../store'

// A command starts once its terminal has a size, and a sign-in needs answers, so the setup shows it on every screen.
export const SetupTerminal = () => {
  const { t } = useLingui()
  const terminalIds = useSetup((state) => state.terminalIds)
  const shownId = useSetup((state) => state.shownTerminalId)
  const isOpen = useSetup((state) => state.isTerminalOpen)
  const allTabs = useTerminals((state) => state.tabs)

  const leaveRef = useRef<HTMLParagraphElement>(null)

  const tabs = allTabs.filter((tab) => terminalIds.includes(tab.id))
  const tab = tabs.find((item) => item.id === shownId) ?? tabs.at(-1)
  const paneId = tab?.activePaneId

  // xterm keeps Tab for the shell, so the keyboard needs another way out. Capture, to come before xterm.
  useEffect(() => {
    if (paneId === undefined) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !event.shiftKey) return
      if (!(event.target instanceof Element) || !event.target.closest('[data-setup-terminal]')) return
      event.preventDefault()
      event.stopPropagation()
      leaveRef.current?.focus()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [paneId])

  if (!tab) return null

  const titles = terminalTitles(allTabs)
  const titleOf = (id: string) => titles.get(id) ?? t`Terminal`
  return (
    <section aria-label={t`Terminal`} className='flex shrink-0 flex-col border-t border-line'>
      <div className='flex min-h-9 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 bg-panel px-3 py-1'>
        {tabs.length > 1 ? (
          <Segmented
            label={t`Terminals`}
            value={tab.id}
            options={tabs.map((item) => ({ id: item.id, label: titleOf(item.id) }))}
            onChange={(id) => useSetup.setState({ shownTerminalId: id, isTerminalOpen: true })}
          />
        ) : (
          <span className='text-[13px] text-foreground'>{titleOf(tab.id)}</span>
        )}
        {isOpen ? (
          <p ref={leaveRef} tabIndex={-1} className='ml-auto text-xs text-muted-foreground outline-none'>
            <Trans>Click in the terminal to answer it. Shift+Esc leaves it. It keeps running after the setup.</Trans>
          </p>
        ) : null}
        <Button
          variant='ghost'
          size='icon-sm'
          className={cn(!isOpen && 'ml-auto')}
          aria-expanded={isOpen}
          aria-label={isOpen ? t`Hide the terminal` : t`Show the terminal`}
          onClick={() => useSetup.setState({ isTerminalOpen: !isOpen })}
        >
          <ChevronDownIcon className={cn(!isOpen && 'rotate-180')} />
        </Button>
      </div>
      {isOpen ? (
        <div data-setup-terminal className='h-51 border-t border-line'>
          <TerminalView key={tab.activePaneId} tabId={tab.id} paneId={tab.activePaneId} isSplit={false} />
        </div>
      ) : null}
    </section>
  )
}
