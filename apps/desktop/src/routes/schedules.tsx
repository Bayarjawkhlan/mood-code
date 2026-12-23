import { Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { usePanelRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { EditorPage } from '@/features/schedules/components/editor-page'
import { GalleryPage } from '@/features/schedules/components/gallery-page'
import { HistoryPage } from '@/features/schedules/components/history-page'
import { ImportDialog } from '@/features/schedules/components/import-dialog'
import { SchedulePanel } from '@/features/schedules/components/schedule-panel'
import { SchedulesHeader } from '@/features/schedules/components/schedules-header'
import { SchedulesSidebar } from '@/features/schedules/components/schedules-sidebar'
import { MIN_RUN_CARD_WIDTH } from '@/features/schedules/constants'
import { useSchedules } from '@/features/schedules/store'
import { RememberedPanel } from '@/features/shell/components/remembered-panel'
import { useLayout } from '@/features/shell/store'
import { useNarrow } from '@/hooks/use-narrow'
import { ClockIcon } from 'lucide-react'

export const Route = createFileRoute('/schedules')({ component: Page })

function Page() {
  const schedules = useSchedules((state) => state.schedules)
  const view = useSchedules((state) => state.view)
  const editor = useSchedules((state) => state.editor)
  const isGalleryOpen = useSchedules((state) => state.isGalleryOpen)
  const isHistoryOpen = useSchedules((state) => state.isHistoryOpen)
  const openSchedule = useSchedules((state) => state.openSchedule)
  const setViewingSchedule = useSchedules((state) => state.setViewingSchedule)
  const update = useSchedules((state) => state.update)
  const setSidebarWidth = useLayout((state) => state.setSidebarWidth)

  const sidebarWidth = useLayout((state) => state.sidebarWidth)

  const sidebarRef = usePanelRef()
  const [isImporting, setIsImporting] = useState(false)
  const [pageRef, isNarrow] = useNarrow(sidebarWidth + MIN_RUN_CARD_WIDTH + 1)

  const schedule = schedules.find((candidate) => candidate.id === view.scheduleId) ?? schedules[0] ?? null
  const scheduleId = schedule?.id ?? null
  const unread = schedule?.unread ?? false
  const isRunOpen = schedule !== null && schedule.history.some((run) => run.id === view.runId)
  const isElsewhere = editor !== null || isGalleryOpen || isHistoryOpen

  // Opening one closes the other pages, so it waits until they are gone.
  useEffect(() => {
    if (!isElsewhere && scheduleId !== null && view.scheduleId !== scheduleId) openSchedule(scheduleId)
  }, [isElsewhere, scheduleId, view.scheduleId, openSchedule])

  useEffect(() => {
    setViewingSchedule(isElsewhere ? null : scheduleId)
    return () => setViewingSchedule(null)
  }, [isElsewhere, scheduleId, setViewingSchedule])

  useEffect(() => {
    if (!isElsewhere && scheduleId !== null && unread) update(scheduleId, { unread: false })
  }, [isElsewhere, scheduleId, unread, update])

  // Only a drag or a keyboard resize is remembered; a narrow window's clamped width must not replace the saved one.
  const handleLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const width = sidebarRef.current?.getSize().inPixels
    if (isUserInteraction && width) setSidebarWidth(width)
  }

  if (editor) return <EditorPage editor={editor} />
  if (isGalleryOpen) return <GalleryPage />
  if (isHistoryOpen) return <HistoryPage />

  return (
    <div ref={pageRef} className='flex h-full min-w-0 flex-col bg-background'>
      <SchedulesHeader onImportTasks={() => setIsImporting(true)} />
      <ResizablePanelGroup orientation='horizontal' className='min-h-0 flex-1' onLayoutChanged={handleLayoutChanged}>
        {isRunOpen && isNarrow ? null : (
          <>
            <RememberedPanel id='sidebar' sizeKey='sidebarWidth' panelRef={sidebarRef} minSize={220} maxSize={480}>
              <div className='flex h-full flex-col border-r border-line bg-background'>
                <SchedulesSidebar openScheduleId={scheduleId} />
              </div>
            </RememberedPanel>
            <ResizableHandle />
          </>
        )}
        <ResizablePanel id='schedules' minSize={360}>
          <div className='flex h-full min-w-0 flex-col bg-background'>
            <div className='min-h-0 flex-1'>
              <div className='h-full min-w-0 overflow-hidden'>
                {schedule ? (
                  <SchedulePanel key={schedule.id} schedule={schedule} view={view} />
                ) : (
                  <Empty className='h-full'>
                    <EmptyHeader>
                      <EmptyMedia variant='icon'>
                        <ClockIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        <Trans>No automation open</Trans>
                      </EmptyTitle>
                      <EmptyDescription>
                        <Trans>Create an automation, or start from a template, with the buttons on the left.</Trans>
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
              </div>
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {isImporting ? <ImportDialog onClose={() => setIsImporting(false)} /> : null}
    </div>
  )
}
