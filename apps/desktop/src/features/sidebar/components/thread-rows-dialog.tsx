import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Segmented } from '@/components/segmented'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useSettings } from '@/features/settings/store'
import type { Settings } from '@/features/settings/types'
import { ROW_PRESET_OPTIONS } from '../constants'
import { DEFAULT_CARD_LINES, DEFAULT_ROW_LAYOUT, ROW_PRESETS, presetOf } from '../row-layout'
import { useRail } from '../store'
import type { RowsDialogTab } from '../store'
import { CardLinesEditor } from './card-lines-editor'
import { RowBoardEditor } from './row-board-editor'
import { ThreadRowPreview } from './thread-row-preview'

export const ThreadRowsDialog = ({ now }: { now: number }) => {
  const tab = useRail((state) => state.rowsDialog)
  const setTab = useRail((state) => state.setRowsDialog)

  return (
    <Dialog open={tab !== null} onOpenChange={(open) => !open && setTab(null)}>
      {tab === null ? null : <ThreadRowsContent now={now} tab={tab} onTab={setTab} />}
    </Dialog>
  )
}

type ThreadRowsContentProps = { now: number; tab: RowsDialogTab; onTab: (tab: RowsDialogTab | null) => void }

const ThreadRowsContent = ({ now, tab, onTab }: ThreadRowsContentProps) => {
  const { t } = useLingui()
  const layout = useSettings((state) => state.rowLayout)
  const update = useSettings((state) => state.update)

  // What a starting point or Reset replaced, until the next change by hand.
  const [replaced, setReplaced] = useState<Partial<Settings> | null>(null)

  const replace = (next: Partial<Settings>) => {
    const { rowLayout, hoverCard, hoverCardLines } = useSettings.getState()
    setReplaced('rowLayout' in next ? { rowLayout } : { hoverCard, hoverCardLines })
    update(next)
  }

  const handleReset = () =>
    replace(
      tab === 'rows' ? { rowLayout: DEFAULT_ROW_LAYOUT } : { hoverCard: true, hoverCardLines: DEFAULT_CARD_LINES }
    )

  const handleUndo = () => {
    if (replaced) update(replaced)
    setReplaced(null)
  }

  return (
    <DialogContent className='flex max-h-[calc(100%-2rem)] flex-col sm:max-w-2xl'>
      <DialogHeader>
        <DialogTitle>
          <Trans>Customize rows</Trans>
        </DialogTitle>
        <DialogDescription>
          <Trans>What a thread shows in the sidebar, and where. Changes apply at once.</Trans>
        </DialogDescription>
      </DialogHeader>
      <Tabs value={tab} onValueChange={(next) => onTab(next === 'card' ? 'card' : 'rows')} className='min-h-0'>
        <TabsList variant='line'>
          <TabsTrigger value='rows'>
            <Trans>Rows</Trans>
          </TabsTrigger>
          <TabsTrigger value='card'>
            <Trans>Hover card</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value='rows' className='-mx-4 flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pt-3'>
          <ThreadRowPreview now={now} />
          <div className='flex flex-wrap items-center gap-x-6 gap-y-3 text-[13px]'>
            <span className='flex items-center gap-2.5'>
              <span id='row-presets-label' className='text-muted-foreground'>
                <Trans>Start from</Trans>
              </span>
              <Segmented
                value={presetOf(layout) ?? 'custom'}
                options={ROW_PRESET_OPTIONS}
                onChange={(preset) => {
                  if (preset !== 'custom')
                    replace({ rowLayout: { ...ROW_PRESETS[preset], sameHeight: layout.sameHeight } })
                }}
                labelledBy='row-presets-label'
              />
            </span>
            <label className='flex items-center gap-2.5'>
              <Switch
                checked={layout.sameHeight}
                onCheckedChange={(sameHeight) => update({ rowLayout: { ...layout, sameHeight } })}
              />
              <Trans>Same height for every row</Trans>
            </label>
          </div>
          <RowBoardEditor
            layout={layout}
            onChange={(rowLayout) => {
              setReplaced(null)
              update({ rowLayout })
            }}
          />
        </TabsContent>
        <TabsContent value='card' className='-mx-4 min-h-0 overflow-y-auto px-4 pt-3'>
          <CardLinesEditor />
        </TabsContent>
      </Tabs>
      <DialogFooter>
        {replaced ? (
          <Button variant='ghost' className='sm:mr-auto' onClick={handleUndo}>
            <Trans>Undo</Trans>
          </Button>
        ) : null}
        <Button variant='ghost' onClick={handleReset} aria-label={tab === 'rows' ? t`Reset rows` : t`Reset hover card`}>
          <Trans>Reset</Trans>
        </Button>
        <Button onClick={() => onTab(null)}>
          <Trans>Done</Trans>
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
