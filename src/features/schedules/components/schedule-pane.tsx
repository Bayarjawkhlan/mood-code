import type { SplitPage } from '@/features/splits/types'

import { SchedulePage } from './schedule-page'
import { SchedulesView } from './schedules-view'

type SchedulePaneProps = { page: SplitPage; trailing?: React.ReactNode }

export const SchedulePane = ({ page, trailing }: SchedulePaneProps) => {
  switch (page.kind) {
    case 'schedules':
      return <SchedulesView trailing={trailing} />
    case 'schedule':
      return <SchedulePage key={page.scheduleId} scheduleId={page.scheduleId} trailing={trailing} />
  }
}
