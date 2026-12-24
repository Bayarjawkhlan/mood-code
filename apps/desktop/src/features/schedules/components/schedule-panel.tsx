import { Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { usePanelRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useNarrow } from '@/hooks/use-narrow'
import { useTranslate } from '@/lib/i18n'
import { CopyIcon, EllipsisIcon, FileUpIcon, PencilIcon, PlayIcon, Trash2Icon } from 'lucide-react'
import { MIN_RUN_CARD_WIDTH, MIN_SCHEDULE_CARD_WIDTH, SCHEDULE_TABS } from '../constants'
import { runNow } from '../runs'
import { useSchedules } from '../store'
import type { Schedule, ScheduleTab, SchedulesView } from '../types'
import { duplicateSchedule, exportSchedules, openScheduleEditor, setScheduleEnabled } from '../utils'
import { DeleteScheduleDialog } from './delete-schedule-dialog'
import { RunCard } from './run-card'
import { ScheduleDetail } from './schedule-detail'
import { ScheduleHistory } from './schedule-history'

type SchedulePanelProps = { schedule: Schedule; view: SchedulesView }

export const SchedulePanel = ({ schedule, view }: SchedulePanelProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const setTab = useSchedules((state) => state.setTab)
  const openRun = useSchedules((state) => state.openRun)
  const openSchedule = useSchedules((state) => state.openSchedule)

  const [isDeleting, setIsDeleting] = useState(false)
  const [lastRunId, setLastRunId] = useState<string | null>(null)
  const [ref, isNarrow] = useNarrow(MIN_SCHEDULE_CARD_WIDTH + MIN_RUN_CARD_WIDTH)

  const handleDuplicate = async () => {
    const copy = await duplicateSchedule(schedule.id)
    if (copy) openSchedule(copy.id)
  }

  const handleCloseRun = () => {
    setLastRunId(view.runId)
    openRun(null)
  }

  const tab = view.scheduleId === schedule.id ? view.tab : 'detail'
  const openRunEntry =
    view.scheduleId === schedule.id && view.runId !== null
      ? (schedule.history.find((run) => run.id === view.runId) ?? null)
      : null
  const scheduleCard = (
    <div className='@container flex h-full min-w-0 flex-col'>
      <header className='flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 py-2.5 pr-3 pl-7'>
        <h1
          title={schedule.name}
          className='min-w-0 flex-1 basis-full truncate text-[17px] font-semibold text-foreground @lg:basis-0'
        >
          {schedule.name}
        </h1>
        <Switch
          checked={schedule.enabled}
          onCheckedChange={(checked) => setScheduleEnabled(schedule.id, checked)}
          aria-label={schedule.enabled ? t`Active` : t`Paused`}
        />
        <span className='min-w-12 flex-1 text-[13px] text-fg2 @lg:flex-none'>
          {schedule.enabled ? <Trans>Active</Trans> : <Trans>Paused</Trans>}
        </span>
        <Button size='sm' onClick={() => runNow(schedule.id)}>
          <PlayIcon />
          <Trans>Run now</Trans>
        </Button>
        <IconTooltip label={t`Edit`}>
          <button
            type='button'
            aria-label={t`Edit`}
            onClick={() => void openScheduleEditor(schedule.id)}
            className='icon-action'
          >
            <PencilIcon />
          </button>
        </IconTooltip>
        <DropdownMenu>
          <IconTooltip label={t`Automation actions`}>
            <DropdownMenuTrigger asChild>
              <button type='button' aria-label={t`Automation actions`} className='icon-action'>
                <EllipsisIcon />
              </button>
            </DropdownMenuTrigger>
          </IconTooltip>
          <DropdownMenuContent align='end' className='min-w-40'>
            <DropdownMenuItem onSelect={() => void handleDuplicate()}>
              <CopyIcon />
              <Trans>Duplicate</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void exportSchedules([schedule])}>
              <FileUpIcon />
              <Trans>Export…</Trans>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant='destructive' onSelect={() => setIsDeleting(true)}>
              <Trash2Icon />
              <Trans>Delete…</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <Tabs
        value={tab}
        onValueChange={(value) => setTab(value as ScheduleTab)}
        className='flex min-h-0 flex-1 flex-col gap-0'
      >
        <div className='shrink-0 border-b border-line px-7'>
          <TabsList variant='line'>
            {SCHEDULE_TABS.map((item) => (
              <TabsTrigger key={item.id} value={item.id}>
                {translate(item.label)}
                {item.id === 'history' && schedule.history.length > 0 ? (
                  <span className='font-mono text-[11px] text-muted-foreground tabular-nums'>
                    {schedule.history.length}
                  </span>
                ) : null}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        <TabsContent value='detail' className='min-h-0 flex-1 overflow-y-auto'>
          <ScheduleDetail schedule={schedule} onEdit={() => void openScheduleEditor(schedule.id)} />
        </TabsContent>
        <TabsContent value='history' className='min-h-0 flex-1 overflow-y-auto'>
          <ScheduleHistory
            schedule={schedule}
            openRunId={openRunEntry?.id ?? null}
            lastRunId={lastRunId}
            onOpen={openRun}
          />
        </TabsContent>
      </Tabs>
      <DeleteScheduleDialog schedule={schedule} open={isDeleting} onOpenChange={setIsDeleting} />
    </div>
  )

  const runCard = openRunEntry ? (
    <RunCard
      key={openRunEntry.id}
      scheduleId={schedule.id}
      run={openRunEntry}
      isAlone={isNarrow}
      onClose={handleCloseRun}
    />
  ) : null
  return (
    <div ref={ref} className='h-full min-w-0'>
      {runCard && isNarrow ? runCard : <RunSplit side={runCard}>{scheduleCard}</RunSplit>}
    </div>
  )
}

type RunSplitProps = { side: ReactNode | null; children: ReactNode }

// The schedule card shrinks first: the run card keeps its pixel width when the window narrows.
const RunSplit = ({ side, children }: RunSplitProps) => {
  const setRunCardWidth = useSchedules((state) => state.setRunCardWidth)

  const runPanelRef = usePanelRef()
  const hasSide = side !== null
  // Read when the run card opens: the library re-registers a panel whose default size changes, which cancels a drag.
  const runCardWidth = useMemo(() => (hasSide ? useSchedules.getState().runCardWidth : 0), [hasSide])

  const handleLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const width = runPanelRef.current?.getSize().inPixels
    if (isUserInteraction && width) setRunCardWidth(width)
  }

  return (
    <ResizablePanelGroup orientation='horizontal' className='h-full' onLayoutChanged={handleLayoutChanged}>
      <ResizablePanel id='schedule-card' minSize={MIN_SCHEDULE_CARD_WIDTH}>
        {children}
      </ResizablePanel>
      {side === null ? null : (
        <>
          <ResizableHandle />
          <ResizablePanel
            id='run-card'
            panelRef={runPanelRef}
            defaultSize={runCardWidth}
            minSize={MIN_RUN_CARD_WIDTH}
            groupResizeBehavior='preserve-pixel-size'
          >
            {side}
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  )
}
