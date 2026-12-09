import { Trans, useLingui } from '@lingui/react/macro'
import { useLayoutEffect, useRef, useState } from 'react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { keys } from '@/features/shortcuts/utils'
import { useWorkspace } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { RotateCcwIcon, XIcon } from 'lucide-react'
import { useSettings, useSettingsDialog } from '../store'
import type { SettingsSection } from '../types'
import { getSection, isSectionDefault, restoreSectionDefaults, searchPageLinks, searchRows } from '../utils'
import { PageLinkCard } from './page-link-card'
import { SettingsNav } from './settings-nav'
import { SettingsSectionBody } from './settings-section-body'

const ESCAPE = keys('Escape')

export const SettingsDialog = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const isOpen = useSettingsDialog((state) => state.isOpen)
  const section = useSettingsDialog((state) => state.section)
  const open = useSettingsDialog((state) => state.open)
  const close = useSettingsDialog((state) => state.close)
  const openProject = useSettingsDialog((state) => state.openProject)
  const projectId = useSettingsDialog((state) => state.projectId)
  const projectName = useWorkspace((state) => state.projects.find((project) => project.id === projectId)?.name ?? null)
  const settings = useSettings()

  const contentRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const [query, setQuery] = useState('')

  // Settings also opens from shortcuts, so there is no Radix trigger; the focused element is remembered instead.
  // Radix sets aria-hidden on the page before it moves focus, so that element is let go first.
  useLayoutEffect(() => {
    if (!isOpen) return
    const active = document.activeElement
    returnFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null
    returnFocusRef.current?.blur()
  }, [isOpen])

  const handleCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    returnFocusRef.current?.focus()
  }

  const handleOpenChange = (next: boolean) => {
    if (next) return
    close()
    setQuery('')
  }

  const handleSelect = (next: SettingsSection) => {
    setQuery('')
    open(next)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
    if ((event.target as HTMLElement).closest('input, textarea, [contenteditable="true"], [role="listbox"]')) return
    event.preventDefault()
    searchRef.current?.focus()
  }

  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    // Radix listens in the capture phase, before a field's own Escape handler can stop it.
    if ((document.activeElement as HTMLElement | null)?.closest('[data-escape-reverts]')) {
      event.preventDefault()
      return
    }
    if (!query || document.activeElement !== searchRef.current) return
    event.preventDefault()
    setQuery('')
  }

  const handleInteractOutside = (event: Event) => {
    if ((event.target as HTMLElement | null)?.closest('[data-sonner-toaster]')) event.preventDefault()
  }

  const isSearching = query.trim().length > 0
  const matches = isSearching ? searchRows(query) : []
  const links = isSearching ? searchPageLinks(query) : []
  const matchedSections = isSearching ? new Set(matches.map((match) => match.section.id)) : null
  const current = getSection(section)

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
          onEscapeKeyDown={handleEscapeKeyDown}
          onInteractOutside={handleInteractOutside}
          onKeyDown={handleKeyDown}
          className='fixed top-1/2 left-1/2 z-50 grid h-[88vh] w-[92vw] max-w-[1200px] -translate-x-1/2 -translate-y-1/2 grid-cols-[232px_minmax(0,1fr)] overflow-hidden rounded-xl bg-background text-[13px] text-foreground shadow-[0_16px_48px_-12px_rgb(0_0_0/0.5)] ring-1 ring-foreground/10 duration-150 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-[0.98] data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-[0.98]'
        >
          <SettingsNav
            section={section}
            query={query}
            matchedSections={matchedSections}
            searchRef={searchRef}
            onQueryChange={setQuery}
            onSelect={handleSelect}
          />

          <div className='flex min-h-0 min-w-0 flex-col'>
            <header className='flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-6'>
              <DialogTitle className='sr-only'>
                <Trans>Settings</Trans>
              </DialogTitle>
              <Breadcrumb className='min-w-0 flex-1'>
                <BreadcrumbList className='text-[13px]'>
                  <BreadcrumbItem>
                    <Trans>Settings</Trans>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator>/</BreadcrumbSeparator>
                  {!isSearching && section === 'projects' && projectId !== null && projectName !== null ? (
                    <>
                      <BreadcrumbItem>
                        <BreadcrumbLink asChild>
                          <button type='button' onClick={() => openProject(null)}>
                            {translate(current.label)}
                          </button>
                        </BreadcrumbLink>
                      </BreadcrumbItem>
                      <BreadcrumbSeparator>/</BreadcrumbSeparator>
                      <BreadcrumbItem>
                        <BreadcrumbPage className='max-w-64 truncate'>{projectName}</BreadcrumbPage>
                      </BreadcrumbItem>
                    </>
                  ) : (
                    <BreadcrumbItem>
                      <BreadcrumbPage>{isSearching ? t`Search` : translate(current.label)}</BreadcrumbPage>
                    </BreadcrumbItem>
                  )}
                </BreadcrumbList>
              </Breadcrumb>
              {isSearching || current.rows.length === 0 ? null : (
                <Button
                  variant='ghost'
                  size='sm'
                  disabled={isSectionDefault(settings, section)}
                  onClick={() => restoreSectionDefaults(section)}
                  className='text-[13px] text-muted-foreground'
                >
                  <RotateCcwIcon data-icon='inline-start' />
                  <Trans>Restore defaults</Trans>
                </Button>
              )}
              <IconTooltip label={t`Close settings`} combo={ESCAPE}>
                <DialogClose asChild>
                  <Button variant='ghost' size='icon-sm' aria-label={t`Close settings`}>
                    <XIcon />
                  </Button>
                </DialogClose>
              </IconTooltip>
            </header>

            <div className='min-h-0 flex-1 overflow-y-auto'>
              <div
                className={cn(
                  'mx-auto flex flex-col gap-8 px-8 py-8',
                  !isSearching && current.id === 'accounts' ? 'max-w-5xl' : 'max-w-3xl'
                )}
              >
                {links.map((link) => (
                  <PageLinkCard key={link.id} link={link} />
                ))}
                {isSearching ? (
                  matches.length > 0 || links.length > 0 ? (
                    matches.map((match) => (
                      <section key={match.section.id} className='flex flex-col gap-3'>
                        <h2 className='px-4 text-sm font-medium text-foreground'>{translate(match.section.label)}</h2>
                        <SettingsSectionBody section={match.section} rows={match.isWhole ? undefined : match.rows} />
                      </section>
                    ))
                  ) : (
                    <Empty className='py-16'>
                      <EmptyHeader>
                        <EmptyTitle className='text-[13px]'>
                          <Trans>No settings match “{query.trim()}”</Trans>
                        </EmptyTitle>
                        <EmptyDescription className='text-xs'>
                          <Trans>Try a shorter or different word.</Trans>
                        </EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  )
                ) : (
                  <section className='flex flex-col gap-3'>
                    <h2 className='px-4 text-sm font-medium text-foreground'>{translate(current.label)}</h2>
                    <SettingsSectionBody section={current} />
                  </section>
                )}
              </div>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
