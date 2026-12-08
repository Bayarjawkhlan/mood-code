import type { SplitPage } from '@/features/splits/types'
import { SchedulePage } from './schedule-page'
import { SchedulesView } from './schedules-view'

type SchedulePaneProps = { page: Exclude<SplitPage, { kind: 'inbox' }> }

export const SchedulePane = ({ page }: SchedulePaneProps) => {
  switch (page.kind) {
    case 'schedules':
      return <SchedulesView />
    case 'schedule':
      return <SchedulePage key={page.scheduleId} scheduleId={page.scheduleId} />
  }
}
