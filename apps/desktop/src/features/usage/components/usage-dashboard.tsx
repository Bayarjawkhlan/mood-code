import { Trans, useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useRef } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { providerLabel } from '@/features/models/utils'
import { UsageList } from '@/features/settings/components/usage-list'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { keys } from '@/features/shortcuts/utils'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, RotateCwIcon, XIcon } from 'lucide-react'
import { MODES, RANGES } from '../constants'
import { useUsageDashboard } from '../store'
import { changeProvider, changeRange, closeUsageDashboard, loadDashboard } from '../utils'
import { DashboardSkeleton } from './dashboard-skeleton'
import { Segmented } from './segmented'
import { SpendView } from './spend-view'

const ESCAPE = keys('Escape')
const ALL = 'all'

export const UsageDashboard = () => {
  const { t } = useLingui()
  const isOpen = useUsageDashboard((state) => state.isOpen)
  const range = useUsageDashboard((state) => state.range)
  const provider = useUsageDashboard((state) => state.provider)
  const mode = useUsageDashboard((state) => state.mode)
  const setMode = useUsageDashboard((state) => state.setMode)
  const load = useUsageDashboard((state) => state.load)
  const isRefreshing = useUsageDashboard((state) => state.isRefreshing)

  const contentRef = useRef<HTMLDivElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)

  // The dashboard opens from the popover, Settings and the palette, so the focused element is remembered.
  useLayoutEffect(() => {
    if (!isOpen) return
    const active = document.activeElement
    returnFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    returnFocusRef.current?.blur()
  }, [isOpen])

  const handleOpenChange = (next: boolean) => {
    if (!next) closeUsageDashboard()
  }

  const handleCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    returnFocusRef.current?.focus()
  }

  const handleProviderChange = (value: string) => {
    const next = load.type === 'ready' ? load.dashboard.providers.find((kind) => kind === value) : undefined
    changeProvider(next ?? null)
  }

  const providers = load.type === 'ready' ? load.dashboard.providers : []
  const isLimits = mode === 'limits'
  const spendMode = mode === 'limits' ? null : mode

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogPortal>
        <DialogOverlay className='modal-overlay' />
        <DialogPrimitive.Content
          ref={contentRef}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            contentRef.current?.focus()
          }}
          onCloseAutoFocus={handleCloseAutoFocus}
          className='fixed top-1/2 left-1/2 z-50 flex h-[88vh] w-[92vw] max-w-[1100px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl bg-background text-[13px] text-foreground shadow-[0_16px_48px_-12px_rgb(0_0_0/0.5)] ring-1 ring-foreground/10 duration-150 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.98] data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-[0.98]'
        >
          <header className='flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-6'>
            <DialogTitle className='sr-only'>
              <Trans>Usage dashboard</Trans>
            </DialogTitle>
            <Breadcrumb className='min-w-0 flex-1'>
              <BreadcrumbList className='text-[13px]'>
                <BreadcrumbItem>
                  <Trans>Usage</Trans>
                </BreadcrumbItem>
                <BreadcrumbSeparator>/</BreadcrumbSeparator>
                <BreadcrumbItem>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant='ghost'
                        size='sm'
                        disabled={isLimits}
                        className='-ml-2 gap-1.5 text-[13px] text-foreground'
                      >
                        {provider ? <AgentLogo agent={provider} className='size-3.5' /> : null}
                        {provider ? providerLabel(provider) : t`All providers`}
                        <ChevronDownIcon className='size-3.5 text-muted-foreground' />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align='start' className='min-w-48'>
                      <DropdownMenuRadioGroup value={provider ?? ALL} onValueChange={handleProviderChange}>
                        <DropdownMenuRadioItem value={ALL}>
                          <Trans>All providers</Trans>
                        </DropdownMenuRadioItem>
                        {providers.length > 0 ? <DropdownMenuSeparator /> : null}
                        {providers.map((kind) => (
                          <DropdownMenuRadioItem key={kind} value={kind}>
                            <AgentLogo agent={kind} className='size-3.5' />
                            {providerLabel(kind)}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            <IconTooltip label={t`Read the logs again`}>
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={t`Read the logs again`}
                disabled={isLimits || load.type === 'loading' || isRefreshing}
                onClick={() => void loadDashboard(true)}
              >
                <RotateCwIcon className={cn(isRefreshing && 'animate-spin')} />
              </Button>
            </IconTooltip>
            <IconTooltip label={t`Close usage dashboard`} combo={ESCAPE}>
              <DialogClose asChild>
                <Button variant='ghost' size='icon-sm' aria-label={t`Close usage dashboard`}>
                  <XIcon />
                </Button>
              </DialogClose>
            </IconTooltip>
          </header>

          <div className='flex shrink-0 flex-wrap items-center justify-between gap-3 px-8 pt-6'>
            {isLimits ? <span /> : <Segmented label={t`Range`} value={range} options={RANGES} onChange={changeRange} />}
            <Segmented label={t`Show`} value={mode} options={MODES} onChange={setMode} />
          </div>

          <div className='min-h-0 flex-1 overflow-y-auto'>
            <div className={cn('mx-auto flex max-w-5xl flex-col gap-6 px-8 py-6', isRefreshing && 'opacity-70')}>
              {spendMode === null ? (
                <div className='rounded-lg border bg-card'>
                  <UsageList />
                </div>
              ) : load.type === 'loading' ? (
                <DashboardSkeleton />
              ) : load.type === 'error' ? (
                <Empty className='py-16'>
                  <EmptyHeader>
                    <EmptyTitle className='text-[13px]'>
                      <Trans>Could not read the usage logs</Trans>
                    </EmptyTitle>
                    <EmptyDescription className='text-xs'>{load.message}</EmptyDescription>
                  </EmptyHeader>
                  <Button variant='outline' size='sm' onClick={() => void loadDashboard(true)}>
                    <Trans>Try again</Trans>
                  </Button>
                </Empty>
              ) : load.dashboard.providers.length === 0 ? (
                <Empty className='py-16'>
                  <EmptyHeader>
                    <EmptyTitle className='text-[13px]'>
                      <Trans>No usage found</Trans>
                    </EmptyTitle>
                    <EmptyDescription className='text-xs'>
                      <Trans>
                        Claude Code, Codex, OpenCode and Gemini CLI write their token counts to log files on this Mac.
                        None has written any in the last 90 days.
                      </Trans>
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <SpendView dashboard={load.dashboard} mode={spendMode} />
              )}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
