import { Trans } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { usePanelRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { ImportDialog } from '@/features/schedules/components/import-dialog'
import { ScheduleDialog } from '@/features/schedules/components/schedule-dialog'
import { SchedulePanel } from '@/features/schedules/components/schedule-panel'
import { SchedulesSidebar } from '@/features/schedules/components/schedules-sidebar'
import { useSchedules } from '@/features/schedules/store'
import { RememberedPanel } from '@/features/shell/components/remembered-panel'
import { TitleRow } from '@/features/shell/components/title-row'
import { useLayout } from '@/features/shell/store'
import { useHasTrafficLights } from '@/features/shell/utils'
import { ClockIcon } from 'lucide-react'

export const Route = createFileRoute('/schedules')({ component: Page })

function Page() {
  const schedules = useSchedules((state) => state.schedules)
  const view = useSchedules((state) => state.view)
  const isCreating = useSchedules((state) => state.isCreateOpen)
  const createWithTemplate = useSchedules((state) => state.createWithTemplate)
  const setCreateOpen = useSchedules((state) => state.setCreateOpen)
  const openSchedule = useSchedules((state) => state.openSchedule)
  const setViewingSchedule = useSchedules((state) => state.setViewingSchedule)
  const update = useSchedules((state) => state.update)
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const setSidebarWidth = useLayout((state) => state.setSidebarWidth)

  const hasTrafficLights = useHasTrafficLights()
  const sidebarRef = usePanelRef()
  const [isImporting, setIsImporting] = useState(false)

  // With none chosen, or the chosen one deleted, the first schedule opens.
  const schedule = schedules.find((candidate) => candidate.id === view.scheduleId) ?? schedules[0] ?? null
  const scheduleId = schedule?.id ?? null
  const unread = schedule?.unread ?? false

  useEffect(() => {
    if (scheduleId !== null && view.scheduleId !== scheduleId) openSchedule(scheduleId)
  }, [scheduleId, view.scheduleId, openSchedule])

  useEffect(() => {
    setViewingSchedule(scheduleId)
    return () => setViewingSchedule(null)
  }, [scheduleId, setViewingSchedule])

  useEffect(() => {
    if (scheduleId !== null && unread) update(scheduleId, { unread: false })
  }, [scheduleId, unread, update])

  // Only a drag or a keyboard resize is remembered; a narrow window's clamped width must not replace the saved one.
  const handleLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const width = sidebarRef.current?.getSize().inPixels
    if (isUserInteraction && width) setSidebarWidth(width)
  }

  const hasStrip = !sidebarOpen && hasTrafficLights
  return (
    <>
      <ResizablePanelGroup orientation='horizontal' className='h-full' onLayoutChanged={handleLayoutChanged}>
        {sidebarOpen ? (
          <>
            <RememberedPanel id='sidebar' sizeKey='sidebarWidth' panelRef={sidebarRef} minSize={220} maxSize={480}>
              <div className='flex h-full flex-col bg-sidebar'>
                <TitleRow />
                <SchedulesSidebar openScheduleId={scheduleId} onImport={() => setIsImporting(true)} />
              </div>
            </RememberedPanel>
            <ResizableHandle />
          </>
        ) : null}
        <ResizablePanel id='schedules' minSize={360}>
          <div className='flex h-full min-w-0 flex-col bg-sidebar'>
            <div data-tauri-drag-region='deep' className={hasStrip ? 'h-11 shrink-0' : 'h-2 shrink-0'} />
            <div className='min-h-0 flex-1 px-2 pb-2'>
              <div className='h-full min-w-0 overflow-hidden rounded-xl border bg-background'>
                {schedule ? (
                  <SchedulePanel key={schedule.id} schedule={schedule} view={view} />
                ) : (
                  <Empty className='h-full'>
                    <EmptyHeader>
                      <EmptyMedia variant='icon'>
                        <ClockIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        <Trans>No schedule open</Trans>
                      </EmptyTitle>
                      <EmptyDescription>
                        <Trans>Create a schedule, or start from a template, with the buttons on the left.</Trans>
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
              </div>
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {isCreating ? (
        <ScheduleDialog
          schedule={null}
          withTemplate={createWithTemplate}
          onClose={() => setCreateOpen(false)}
          onCreated={(created) => openSchedule(created.id)}
        />
      ) : null}
      {isImporting ? <ImportDialog onClose={() => setIsImporting(false)} /> : null}
    </>
  )
}
